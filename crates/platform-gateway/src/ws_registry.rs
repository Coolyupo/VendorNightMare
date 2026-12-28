use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use tokio::sync::oneshot;

/// Reason an active WebSocket connection is terminated by the gateway.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RevokeReason {
    LoggedOut,
    SessionDeleted,
    UserDisabled,
    SessionExpired,
}

impl RevokeReason {
    pub fn as_close_reason(self) -> &'static str {
        match self {
            Self::LoggedOut => "session logged out",
            Self::SessionDeleted => "session revoked",
            Self::UserDisabled => "user disabled",
            Self::SessionExpired => "session expired",
        }
    }
}

type ConnectionEntry = (u64, oneshot::Sender<RevokeReason>);
type ConnectionMap = HashMap<String, Vec<ConnectionEntry>>;

/// Tracks active `/ws/watch` and `pods/exec` WebSocket connections keyed by session hash so
/// logout, Session CR deletion, or watcher relist disappearance immediately tears down all
/// associated sockets and upstream tasks (S7).
#[derive(Clone, Debug, Default)]
pub struct WsRegistry {
    next_id: Arc<AtomicU64>,
    connections: Arc<Mutex<ConnectionMap>>,
}

impl WsRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    /// Registers an active connection under `session_hash` and returns a cancellation receiver
    /// plus an RAII guard that automatically unregisters the connection on drop.
    pub fn register(
        &self,
        session_hash: impl Into<String>,
    ) -> (WsRegistrationGuard, oneshot::Receiver<RevokeReason>) {
        let session_hash = session_hash.into();
        let conn_id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let (tx, rx) = oneshot::channel();
        {
            let mut guard = self.connections.lock().expect("ws registry lock poisoned");
            guard
                .entry(session_hash.clone())
                .or_default()
                .push((conn_id, tx));
        }
        let reg_guard = WsRegistrationGuard {
            registry: self.clone(),
            session_hash,
            conn_id,
        };
        (reg_guard, rx)
    }

    fn unregister(&self, session_hash: &str, conn_id: u64) {
        let mut guard = self.connections.lock().expect("ws registry lock poisoned");
        let remove_key = if let Some(list) = guard.get_mut(session_hash) {
            list.retain(|(id, _)| *id != conn_id);
            list.is_empty()
        } else {
            false
        };
        if remove_key {
            guard.remove(session_hash);
        }
    }

    /// Immediately signals every active WebSocket registered for `session_hash` to terminate.
    pub fn revoke_session(&self, session_hash: &str, reason: RevokeReason) -> usize {
        let entries = {
            let mut guard = self.connections.lock().expect("ws registry lock poisoned");
            guard.remove(session_hash)
        };
        let Some(entries) = entries else {
            return 0;
        };
        let count = entries.len();
        for (_, tx) in entries {
            let _ = tx.send(reason);
        }
        count
    }

    /// Returns all session hashes currently having at least one registered active WebSocket.
    pub fn active_session_hashes(&self) -> Vec<String> {
        let guard = self.connections.lock().expect("ws registry lock poisoned");
        guard.keys().cloned().collect()
    }

    /// Returns the number of currently registered active WebSockets for `session_hash`.
    pub fn active_count(&self, session_hash: &str) -> usize {
        let guard = self.connections.lock().expect("ws registry lock poisoned");
        guard.get(session_hash).map(Vec::len).unwrap_or(0)
    }
}

/// RAII handle that unregisters a WebSocket connection when dropped.
#[derive(Debug)]
pub struct WsRegistrationGuard {
    registry: WsRegistry,
    session_hash: String,
    conn_id: u64,
}

impl Drop for WsRegistrationGuard {
    fn drop(&mut self) {
        self.registry.unregister(&self.session_hash, self.conn_id);
    }
}
