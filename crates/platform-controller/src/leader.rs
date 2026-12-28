//! Lease-based leader election for `platform-controller` (D7).
//!
//! Uses `coordination.k8s.io/v1` `Lease` in `platform-system` with optimistic concurrency
//! (`metadata.resourceVersion`). Peer lease expiry is measured purely from how long this process
//! has observed the lease record remaining unchanged on its local monotonic clock, never by
//! comparing against the peer's wall clock.

use std::time::Duration;

use anyhow::Result;
use k8s_openapi::api::coordination::v1::{Lease, LeaseSpec};
use k8s_openapi::apimachinery::pkg::apis::meta::v1::{MicroTime, ObjectMeta};
use k8s_openapi::jiff::{SignedDuration, Timestamp};
use kube::api::{Api, PostParams};
use kube::Client;
use platform_api_types::PLATFORM_SYSTEM_NAMESPACE;
use tokio::sync::{oneshot, watch};
use tokio::task::JoinHandle;
use tokio::time::Instant;

pub const DEFAULT_LEASE_NAME: &str = "platform-controller";
pub const DEFAULT_LEASE_DURATION: Duration = Duration::from_secs(15);
pub const DEFAULT_RENEW_INTERVAL: Duration = Duration::from_secs(2);
pub const DEFAULT_RENEW_DEADLINE: Duration = Duration::from_secs(10);
pub const DEFAULT_RETRY_INTERVAL: Duration = Duration::from_secs(2);

#[derive(Clone, Debug)]
pub struct LeaderConfig {
    pub namespace: String,
    pub lease_name: String,
    pub holder_identity: String,
    pub lease_duration: Duration,
    pub renew_interval: Duration,
    pub renew_deadline: Duration,
    pub retry_interval: Duration,
}

impl LeaderConfig {
    pub fn from_env() -> Self {
        let holder_identity = std::env::var("POD_NAME")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| {
                std::env::var("HOSTNAME")
                    .ok()
                    .filter(|s| !s.trim().is_empty())
            })
            .unwrap_or_else(|| "platform-controller-local".to_string());
        Self {
            namespace: PLATFORM_SYSTEM_NAMESPACE.to_string(),
            lease_name: DEFAULT_LEASE_NAME.to_string(),
            holder_identity,
            lease_duration: DEFAULT_LEASE_DURATION,
            renew_interval: DEFAULT_RENEW_INTERVAL,
            renew_deadline: DEFAULT_RENEW_DEADLINE,
            retry_interval: DEFAULT_RETRY_INTERVAL,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct LeaseFingerprint {
    holder: Option<String>,
    renew_time: Option<Timestamp>,
    transitions: Option<i32>,
}

impl LeaseFingerprint {
    fn from_lease(lease: &Lease) -> Self {
        let spec = lease.spec.as_ref();
        Self {
            holder: spec.and_then(|s| s.holder_identity.clone()),
            renew_time: spec.and_then(|s| s.renew_time.as_ref().map(|t| t.0)),
            transitions: spec.and_then(|s| s.lease_transitions),
        }
    }
}

#[derive(Clone, Debug)]
struct ObservedLease {
    fingerprint: LeaseFingerprint,
    duration_secs: i32,
    observed_at: Instant,
}

/// Lease-based leader elector tied to a local monotonic clock anchor so virtual time advances
/// cleanly under `tokio::time::pause()`.
#[derive(Clone)]
pub struct LeaderElector {
    client: Client,
    config: LeaderConfig,
    epoch_wall: Timestamp,
    epoch_mono: Instant,
}

impl LeaderElector {
    pub fn new(client: Client, config: LeaderConfig) -> Self {
        Self {
            client,
            config,
            epoch_wall: Timestamp::now(),
            epoch_mono: Instant::now(),
        }
    }

    fn now_timestamp(&self) -> Timestamp {
        let elapsed = Instant::now().saturating_duration_since(self.epoch_mono);
        let signed = SignedDuration::try_from(elapsed).unwrap_or(SignedDuration::ZERO);
        self.epoch_wall
            .checked_add(signed)
            .unwrap_or(self.epoch_wall)
    }

    fn lease_api(&self) -> Api<Lease> {
        Api::namespaced(self.client.clone(), &self.config.namespace)
    }

    fn lease_duration_secs(&self) -> i32 {
        self.config
            .lease_duration
            .as_secs()
            .clamp(1, i32::MAX as u64) as i32
    }

    /// Waits until this instance acquires the Lease (`Ok(Some((lease, acquire_started_at)))`) or
    /// `shutdown` signals exit while still standby (`Ok(None)`).
    ///
    /// Returns the local monotonic `Instant` taken immediately *before* the winning `create`/`replace`
    /// RPC was sent so `spawn_renew_loop` anchors `renew_deadline` to request send time rather than
    /// response arrival time.
    pub async fn acquire(
        &self,
        shutdown: &mut watch::Receiver<bool>,
    ) -> Result<Option<(Lease, Instant)>> {
        let mut observed: Option<ObservedLease> = None;

        loop {
            if *shutdown.borrow() {
                return Ok(None);
            }

            match self.try_acquire_once(&mut observed).await {
                Ok(Some((lease, started_at))) => {
                    tracing::info!(
                        holder = %self.config.holder_identity,
                        lease = %self.config.lease_name,
                        namespace = %self.config.namespace,
                        "acquired leader election lease"
                    );
                    return Ok(Some((lease, started_at)));
                }
                Ok(None) => {}
                Err(error) => {
                    tracing::warn!(
                        holder = %self.config.holder_identity,
                        %error,
                        "leader election attempt failed; retrying"
                    );
                }
            }

            tokio::select! {
                _ = tokio::time::sleep(self.config.retry_interval) => {}
                changed = shutdown.changed() => {
                    if changed.is_err() || *shutdown.borrow() {
                        return Ok(None);
                    }
                }
            }
        }
    }

    async fn try_acquire_once(
        &self,
        observed: &mut Option<ObservedLease>,
    ) -> Result<Option<(Lease, Instant)>> {
        let api = self.lease_api();
        let now_mono = Instant::now();
        let now_ts = self.now_timestamp();

        match api.get_opt(&self.config.lease_name).await? {
            None => {
                let lease = Lease {
                    metadata: ObjectMeta {
                        name: Some(self.config.lease_name.clone()),
                        namespace: Some(self.config.namespace.clone()),
                        ..Default::default()
                    },
                    spec: Some(LeaseSpec {
                        holder_identity: Some(self.config.holder_identity.clone()),
                        lease_duration_seconds: Some(self.lease_duration_secs()),
                        acquire_time: Some(MicroTime(now_ts)),
                        renew_time: Some(MicroTime(now_ts)),
                        lease_transitions: Some(0),
                        ..Default::default()
                    }),
                };
                let attempt_start = Instant::now();
                match api.create(&PostParams::default(), &lease).await {
                    Ok(created) => Ok(Some((created, attempt_start))),
                    Err(e) if is_conflict(&e) => Ok(None),
                    Err(e) => Err(e.into()),
                }
            }
            Some(existing) => {
                let fp = LeaseFingerprint::from_lease(&existing);
                let holder = fp.holder.as_deref().unwrap_or("");
                let existing_dur = existing
                    .spec
                    .as_ref()
                    .and_then(|s| s.lease_duration_seconds)
                    .unwrap_or_else(|| self.lease_duration_secs())
                    .max(1);

                // Track how long this exact lease record has remained unchanged locally.
                let changed = observed
                    .as_ref()
                    .map(|prev| prev.fingerprint != fp)
                    .unwrap_or(true);
                if changed {
                    *observed = Some(ObservedLease {
                        fingerprint: fp.clone(),
                        duration_secs: existing_dur,
                        observed_at: now_mono,
                    });
                }

                let is_empty = holder.is_empty();
                let is_self = holder == self.config.holder_identity;
                let peer_expired = !is_empty
                    && !is_self
                    && observed
                        .as_ref()
                        .map(|obs| {
                            now_mono.saturating_duration_since(obs.observed_at)
                                >= Duration::from_secs(obs.duration_secs as u64)
                        })
                        .unwrap_or(false);

                if !is_empty && !is_self && !peer_expired {
                    return Ok(None);
                }

                let prev_transitions = existing
                    .spec
                    .as_ref()
                    .and_then(|s| s.lease_transitions)
                    .unwrap_or(0);
                let next_transitions = if is_self {
                    prev_transitions
                } else {
                    prev_transitions.saturating_add(1)
                };
                let acquire_time = if is_self {
                    existing
                        .spec
                        .as_ref()
                        .and_then(|s| s.acquire_time.clone())
                        .unwrap_or(MicroTime(now_ts))
                } else {
                    MicroTime(now_ts)
                };

                let mut updated = existing.clone();
                updated.spec = Some(LeaseSpec {
                    holder_identity: Some(self.config.holder_identity.clone()),
                    lease_duration_seconds: Some(self.lease_duration_secs()),
                    acquire_time: Some(acquire_time),
                    renew_time: Some(MicroTime(now_ts)),
                    lease_transitions: Some(next_transitions),
                    ..Default::default()
                });

                let attempt_start = Instant::now();
                match api
                    .replace(&self.config.lease_name, &PostParams::default(), &updated)
                    .await
                {
                    Ok(saved) => Ok(Some((saved, attempt_start))),
                    Err(e) if is_conflict(&e) => Ok(None),
                    Err(e) => Err(e.into()),
                }
            }
        }
    }

    /// Spawns a background renewal loop that keeps extending the acquired Lease until either:
    /// - `stop_rx` becomes `true` (graceful shutdown after reconcilers finish draining), returning
    ///   `Some(latest_lease)` for explicit release, or
    /// - renewal fails past `renew_deadline` (measured from the local send time of the last
    ///   successful write) or hits `409 Conflict`, notifying `lost_tx` and returning `None`.
    pub fn spawn_renew_loop(
        self,
        mut current_lease: Lease,
        initial_send_time: Instant,
        mut stop_rx: watch::Receiver<bool>,
        lost_tx: oneshot::Sender<()>,
    ) -> JoinHandle<Option<Lease>> {
        let mut last_renewed = initial_send_time;
        tokio::spawn(async move {
            let api = self.lease_api();

            loop {
                let deadline = last_renewed + self.config.renew_deadline;
                let now = Instant::now();
                if now >= deadline {
                    tracing::error!(
                        holder = %self.config.holder_identity,
                        "leader lease renewal deadline exceeded; stepping down"
                    );
                    let _ = lost_tx.send(());
                    return None;
                }

                let wait = self.config.renew_interval.min(deadline - now);
                tokio::select! {
                    _ = tokio::time::sleep(wait) => {}
                    changed = stop_rx.changed() => {
                        if changed.is_err() || *stop_rx.borrow() {
                            return Some(current_lease);
                        }
                    }
                }

                if *stop_rx.borrow() {
                    return Some(current_lease);
                }

                let mut next = current_lease.clone();
                let attempt_start = Instant::now();
                let now_ts = self.now_timestamp();
                let spec = next.spec.get_or_insert_with(Default::default);
                spec.holder_identity = Some(self.config.holder_identity.clone());
                spec.lease_duration_seconds = Some(self.lease_duration_secs());
                spec.renew_time = Some(MicroTime(now_ts));

                // Bound the in-flight replace RPC by the absolute `last_renewed + renew_deadline`
                // so a stalled API server cannot delay step-down past the deadline (split-brain).
                let post_params = PostParams::default();
                let replace_result = tokio::select! {
                    biased;
                    _ = tokio::time::sleep_until(deadline) => {
                        tracing::error!(
                            holder = %self.config.holder_identity,
                            "leader lease renewal RPC timed out at renew_deadline; stepping down"
                        );
                        let _ = lost_tx.send(());
                        return None;
                    }
                    changed = stop_rx.changed() => {
                        if changed.is_err() || *stop_rx.borrow() {
                            return Some(current_lease);
                        }
                        continue;
                    }
                    res = api.replace(&self.config.lease_name, &post_params, &next) => res,
                };

                match replace_result {
                    Ok(saved) => {
                        current_lease = saved;
                        // Anchor the next deadline to when this successful write was *sent*, not
                        // when its response returned, so delayed responses can never push
                        // step-down past a standby replica's takeover window.
                        last_renewed = attempt_start;
                    }
                    Err(e) if is_conflict(&e) => {
                        tracing::error!(
                            holder = %self.config.holder_identity,
                            error = %e,
                            "leader lease lost due to conflict"
                        );
                        let _ = lost_tx.send(());
                        return None;
                    }
                    Err(e) => {
                        if Instant::now() >= deadline {
                            tracing::error!(
                                holder = %self.config.holder_identity,
                                error = %e,
                                "leader lease renewal failed past deadline"
                            );
                            let _ = lost_tx.send(());
                            return None;
                        }
                        tracing::warn!(
                            holder = %self.config.holder_identity,
                            error = %e,
                            "leader lease renewal failed; will retry before deadline"
                        );
                    }
                }
            }
        })
    }

    /// Gracefully releases the Lease so a standby replica can take over immediately.
    pub async fn release(&self, mut lease: Lease) {
        let now_ts = self.now_timestamp();
        let spec = lease.spec.get_or_insert_with(Default::default);
        spec.holder_identity = None;
        spec.lease_duration_seconds = Some(1);
        spec.renew_time = Some(MicroTime(now_ts));

        match tokio::time::timeout(
            Duration::from_secs(3),
            self.lease_api()
                .replace(&self.config.lease_name, &PostParams::default(), &lease),
        )
        .await
        {
            Ok(Ok(_)) => tracing::info!(
                holder = %self.config.holder_identity,
                lease = %self.config.lease_name,
                "released leader election lease"
            ),
            Ok(Err(error)) => tracing::warn!(
                holder = %self.config.holder_identity,
                %error,
                "failed to release leader election lease"
            ),
            Err(_) => tracing::warn!(
                holder = %self.config.holder_identity,
                lease = %self.config.lease_name,
                "timed out releasing leader election lease"
            ),
        }
    }
}

fn is_conflict(err: &kube::Error) -> bool {
    matches!(err, kube::Error::Api(resp) if resp.code == 409)
}
