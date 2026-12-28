use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use time::OffsetDateTime;
use tokio::sync::Notify;

/// Injectable time source so session expiration, rate-limit windows, and WebSocket expiry
/// timers can be tested deterministically without real sleeps.
pub trait Clock: Send + Sync + 'static {
    fn now(&self) -> OffsetDateTime;

    fn sleep_until(&self, deadline: OffsetDateTime) -> Pin<Box<dyn Future<Output = ()> + Send>>;
}

/// Production wall-clock implementation backed by UTC system time and Tokio timers.
#[derive(Clone, Debug, Default)]
pub struct SystemClock;

impl Clock for SystemClock {
    fn now(&self) -> OffsetDateTime {
        OffsetDateTime::now_utc()
    }

    fn sleep_until(&self, deadline: OffsetDateTime) -> Pin<Box<dyn Future<Output = ()> + Send>> {
        Box::pin(async move {
            loop {
                let now = OffsetDateTime::now_utc();
                if now >= deadline {
                    return;
                }
                let remaining = (deadline - now)
                    .try_into()
                    .unwrap_or_else(|_| Duration::from_millis(10));
                // Cap single sleep interval to handle clock adjustments gracefully.
                let step = remaining.min(Duration::from_secs(3600));
                tokio::time::sleep(step).await;
            }
        })
    }
}

/// Controllable clock for deterministic offline tests.
#[derive(Clone, Debug)]
pub struct ManualClock {
    now: Arc<Mutex<OffsetDateTime>>,
    notify: Arc<Notify>,
}

impl ManualClock {
    pub fn new(start: OffsetDateTime) -> Self {
        Self {
            now: Arc::new(Mutex::new(start)),
            notify: Arc::new(Notify::new()),
        }
    }

    pub fn advance(&self, delta: time::Duration) {
        let mut guard = self.now.lock().expect("manual clock lock poisoned");
        *guard += delta;
        drop(guard);
        self.notify.notify_waiters();
    }

    pub fn set(&self, instant: OffsetDateTime) {
        let mut guard = self.now.lock().expect("manual clock lock poisoned");
        *guard = instant;
        drop(guard);
        self.notify.notify_waiters();
    }
}

impl Clock for ManualClock {
    fn now(&self) -> OffsetDateTime {
        *self.now.lock().expect("manual clock lock poisoned")
    }

    fn sleep_until(&self, deadline: OffsetDateTime) -> Pin<Box<dyn Future<Output = ()> + Send>> {
        let now_lock = Arc::clone(&self.now);
        let notify = Arc::clone(&self.notify);
        Box::pin(async move {
            loop {
                let notified = notify.notified();
                {
                    let current = *now_lock.lock().expect("manual clock lock poisoned");
                    if current >= deadline {
                        return;
                    }
                }
                notified.await;
            }
        })
    }
}
