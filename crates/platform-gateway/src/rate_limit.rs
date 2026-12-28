use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};

use ring::digest::{digest, SHA256};
use time::{Duration, OffsetDateTime};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

/// Hard upper bound on tracked keys per bucket table to prevent unbounded memory growth.
const DEFAULT_MAX_TRACKED_KEYS: usize = 10_000;

/// Fixed 32-byte hashed bucket key so arbitrarily long inputs can never inflate memory usage (M3).
type BucketKey = [u8; 32];

fn hash_bucket_key(raw: &str) -> BucketKey {
    let d = digest(&SHA256, raw.as_bytes());
    let mut key = [0u8; 32];
    key.copy_from_slice(d.as_ref());
    key
}

#[derive(Clone, Debug)]
struct BucketTable {
    max_attempts: u32,
    window: Duration,
    max_entries: usize,
    last_sweep: Option<OffsetDateTime>,
    entries: HashMap<BucketKey, VecDeque<OffsetDateTime>>,
}

impl BucketTable {
    fn new(max_attempts: u32, window: Duration, max_entries: usize) -> Self {
        Self {
            max_attempts,
            window,
            max_entries: max_entries.max(1),
            last_sweep: None,
            entries: HashMap::new(),
        }
    }

    fn prune_bucket(bucket: &mut VecDeque<OffsetDateTime>, cutoff: OffsetDateTime) {
        while let Some(&ts) = bucket.front() {
            if ts <= cutoff {
                bucket.pop_front();
            } else {
                break;
            }
        }
    }

    /// Periodically sweeps expired buckets whenever at least one window has elapsed since the
    /// last sweep so stale keys cannot accumulate across windows (M3).
    fn maybe_sweep(&mut self, now: OffsetDateTime) {
        let should_sweep = match self.last_sweep {
            None => true,
            Some(prev) => now - prev >= self.window,
        };
        if !should_sweep {
            return;
        }
        let cutoff = now - self.window;
        self.entries.retain(|_, bucket| {
            Self::prune_bucket(bucket, cutoff);
            !bucket.is_empty()
        });
        // Release excess HashMap capacity when entries have drained.
        if self.entries.capacity() > 64 && self.entries.len() * 4 < self.entries.capacity() {
            self.entries.shrink_to(self.entries.len().max(16));
        }
        self.last_sweep = Some(now);
    }

    fn check(&mut self, raw_key: &str, now: OffsetDateTime) -> Option<u64> {
        self.maybe_sweep(now);
        if self.max_attempts == 0 {
            return Some(self.window.whole_seconds().max(1) as u64);
        }
        let key = hash_bucket_key(raw_key);
        let cutoff = now - self.window;
        let remove = if let Some(bucket) = self.entries.get_mut(&key) {
            Self::prune_bucket(bucket, cutoff);
            if bucket.len() >= self.max_attempts as usize {
                let oldest = *bucket.front().expect("non-empty bucket");
                let retry_at = oldest + self.window;
                let secs = (retry_at - now).whole_seconds().max(1) as u64;
                return Some(secs);
            }
            bucket.is_empty()
        } else {
            false
        };
        if remove {
            self.entries.remove(&key);
        }
        None
    }

    fn record_failure(&mut self, raw_key: &str, now: OffsetDateTime) {
        self.maybe_sweep(now);
        let key = hash_bucket_key(raw_key);
        let cutoff = now - self.window;
        if !self.entries.contains_key(&key) && self.entries.len() >= self.max_entries {
            self.evict_expired_or_oldest(cutoff);
        }
        let bucket = self.entries.entry(key).or_default();
        Self::prune_bucket(bucket, cutoff);
        bucket.push_back(now);
    }

    fn clear(&mut self, raw_key: &str) {
        let key = hash_bucket_key(raw_key);
        self.entries.remove(&key);
    }

    fn evict_expired_or_oldest(&mut self, cutoff: OffsetDateTime) {
        self.entries.retain(|_, bucket| {
            Self::prune_bucket(bucket, cutoff);
            !bucket.is_empty()
        });
        if self.entries.len() >= self.max_entries {
            if let Some(oldest_key) = self
                .entries
                .iter()
                .min_by_key(|(_, bucket)| bucket.back().copied())
                .map(|(k, _)| *k)
            {
                self.entries.remove(&oldest_key);
            }
        }
    }

    fn len(&self) -> usize {
        self.entries.len()
    }
}

#[derive(Debug)]
struct RateLimiterInner {
    per_account: BucketTable,
    per_source: BucketTable,
}

/// Bounded, time-expiring per-account and per-source login rate limiter paired with a concurrency
/// semaphore guarding Argon2id password verification (S5, M3).
///
/// Keys are hashed to fixed 32-byte SHA-256 digests and expired buckets are swept periodically so
/// unauthenticated callers cannot exhaust memory with oversized or rotating usernames.
#[derive(Clone, Debug)]
pub struct LoginRateLimiter {
    inner: Arc<Mutex<RateLimiterInner>>,
    verify_semaphore: Arc<Semaphore>,
}

impl LoginRateLimiter {
    pub fn new(
        per_account_max: u32,
        per_source_max: u32,
        window_seconds: u64,
        max_concurrent_verifications: usize,
    ) -> Self {
        Self::with_capacity(
            per_account_max,
            per_source_max,
            window_seconds,
            max_concurrent_verifications,
            DEFAULT_MAX_TRACKED_KEYS,
        )
    }

    pub fn with_capacity(
        per_account_max: u32,
        per_source_max: u32,
        window_seconds: u64,
        max_concurrent_verifications: usize,
        max_entries: usize,
    ) -> Self {
        let window = Duration::seconds(window_seconds.max(1) as i64);
        Self {
            inner: Arc::new(Mutex::new(RateLimiterInner {
                per_account: BucketTable::new(per_account_max, window, max_entries),
                per_source: BucketTable::new(per_source_max, window, max_entries),
            })),
            verify_semaphore: Arc::new(Semaphore::new(max_concurrent_verifications.max(1))),
        }
    }

    /// Checks whether the optional valid `account` or request `source` is currently rate-limited.
    /// Returns `Some(retry_after_seconds)` if blocked, `None` if allowed.
    pub fn check_limited(
        &self,
        account: Option<&str>,
        source: &str,
        now: OffsetDateTime,
    ) -> Option<u64> {
        let mut inner = self.inner.lock().expect("rate limiter lock poisoned");
        let acc_retry = account.and_then(|acc| inner.per_account.check(acc, now));
        let src_retry = inner.per_source.check(source, now);
        match (acc_retry, src_retry) {
            (Some(a), Some(b)) => Some(a.max(b)),
            (Some(a), None) => Some(a),
            (None, Some(b)) => Some(b),
            (None, None) => None,
        }
    }

    /// Records a failed login attempt for the request source and, when `account` is a valid
    /// username, for the target account as well.
    pub fn record_failure(&self, account: Option<&str>, source: &str, now: OffsetDateTime) {
        let mut inner = self.inner.lock().expect("rate limiter lock poisoned");
        if let Some(acc) = account {
            inner.per_account.record_failure(acc, now);
        }
        inner.per_source.record_failure(source, now);
    }

    /// Clears the per-account failure bucket after a valid login.
    pub fn record_success(&self, account: &str) {
        let mut inner = self.inner.lock().expect("rate limiter lock poisoned");
        inner.per_account.clear(account);
    }

    /// Non-blocking acquisition of a password-verification concurrency permit.
    pub fn try_acquire_verify_permit(&self) -> Option<OwnedSemaphorePermit> {
        Arc::clone(&self.verify_semaphore).try_acquire_owned().ok()
    }

    /// Returns `(account_buckets, source_buckets)` currently retained in memory.
    pub fn tracked_bucket_counts(&self) -> (usize, usize) {
        let inner = self.inner.lock().expect("rate limiter lock poisoned");
        (inner.per_account.len(), inner.per_source.len())
    }
}
