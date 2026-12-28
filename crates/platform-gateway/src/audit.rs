use std::sync::{Arc, Mutex};

use serde::Serialize;
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;

/// Outcome of an audited authentication action.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AuditOutcome {
    Success,
    Failure,
    RateLimited,
}

/// Structured audit record emitted for login and logout actions (S5).
///
/// Structurally excludes passwords, Argon2id PHC hashes, raw session cookies, and CSRF tokens.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct AuditEvent {
    pub timestamp: String,
    pub event: &'static str,
    pub outcome: AuditOutcome,
    pub username: String,
    pub source: String,
    pub reason: &'static str,
}

impl AuditEvent {
    pub fn new(
        now: OffsetDateTime,
        event: &'static str,
        outcome: AuditOutcome,
        username: &str,
        source: &str,
        reason: &'static str,
    ) -> Self {
        Self {
            timestamp: now
                .format(&Rfc3339)
                .unwrap_or_else(|_| "1970-01-01T00:00:00Z".to_string()),
            event,
            outcome,
            username: sanitize_audit_field(username, 64),
            source: sanitize_audit_field(source, 64),
            reason,
        }
    }
}

/// Sanitizes untrusted strings before logging to avoid log injection or oversized entries.
fn sanitize_audit_field(raw: &str, max_len: usize) -> String {
    raw.chars()
        .filter(|c| !c.is_control())
        .take(max_len)
        .collect()
}

/// Sink for structured authentication audit events.
pub trait AuditSink: Send + Sync + 'static {
    fn record(&self, event: AuditEvent);
}

/// Default production sink emitting structured `tracing` events under target `akuma::audit`.
#[derive(Clone, Debug, Default)]
pub struct TracingAuditSink;

impl AuditSink for TracingAuditSink {
    fn record(&self, event: AuditEvent) {
        match event.outcome {
            AuditOutcome::Success => {
                tracing::info!(
                    target: "akuma::audit",
                    event = event.event,
                    outcome = "success",
                    username = %event.username,
                    source = %event.source,
                    reason = event.reason,
                    timestamp = %event.timestamp,
                    "authentication audit event"
                );
            }
            AuditOutcome::Failure => {
                tracing::warn!(
                    target: "akuma::audit",
                    event = event.event,
                    outcome = "failure",
                    username = %event.username,
                    source = %event.source,
                    reason = event.reason,
                    timestamp = %event.timestamp,
                    "authentication audit event"
                );
            }
            AuditOutcome::RateLimited => {
                tracing::warn!(
                    target: "akuma::audit",
                    event = event.event,
                    outcome = "rate_limited",
                    username = %event.username,
                    source = %event.source,
                    reason = event.reason,
                    timestamp = %event.timestamp,
                    "authentication audit event"
                );
            }
        }
    }
}

/// In-memory capturing sink (also forwards to `TracingAuditSink`) for tests.
#[derive(Clone, Debug, Default)]
pub struct CapturingAuditSink {
    events: Arc<Mutex<Vec<AuditEvent>>>,
}

impl CapturingAuditSink {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn snapshot(&self) -> Vec<AuditEvent> {
        self.events
            .lock()
            .expect("audit sink lock poisoned")
            .clone()
    }
}

impl AuditSink for CapturingAuditSink {
    fn record(&self, event: AuditEvent) {
        TracingAuditSink.record(event.clone());
        self.events
            .lock()
            .expect("audit sink lock poisoned")
            .push(event);
    }
}
