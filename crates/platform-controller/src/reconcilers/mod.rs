//! Reconcilers hosted by `platform-controller`.

pub mod catalog;
pub mod identity;
pub mod namespace;
pub mod tenant;

use std::fmt;
use std::hash::{DefaultHasher, Hash, Hasher};

use kube::Resource;
use platform_api_types::Condition;
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;
use tokio::sync::watch;

/// Standard error wrapper for kube-rs controller reconcile callbacks.
#[derive(Debug)]
pub struct ReconcileError(pub anyhow::Error);

impl fmt::Display for ReconcileError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl std::error::Error for ReconcileError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        Some(self.0.as_ref())
    }
}

impl From<anyhow::Error> for ReconcileError {
    fn from(err: anyhow::Error) -> Self {
        Self(err)
    }
}

impl From<kube::Error> for ReconcileError {
    fn from(err: kube::Error) -> Self {
        Self(err.into())
    }
}

/// Predicate key that changes only on `metadata.generation` or deletion timestamp so status
/// patches written by our reconcilers never re-trigger self-reconciliation.
pub fn spec_or_deletion<K: Resource>(object: &K) -> Option<u64> {
    let mut hasher = DefaultHasher::new();
    object.meta().generation.hash(&mut hasher);
    object.meta().deletion_timestamp.is_some().hash(&mut hasher);
    Some(hasher.finish())
}

/// Waits until `shutdown` transitions to `true` (or its sender is dropped).
pub async fn wait_for_shutdown(mut shutdown: watch::Receiver<bool>) {
    while !*shutdown.borrow() {
        if shutdown.changed().await.is_err() {
            break;
        }
    }
}

/// Returns `true` when `err` is a Kubernetes `404 NotFound` API response.
pub fn is_not_found(err: &kube::Error) -> bool {
    matches!(err, kube::Error::Api(resp) if resp.code == 404)
}

/// Builds a `Ready` condition while preserving `last_transition_time` when the existing
/// condition already has the same `status`.
pub fn build_ready_condition(
    existing: &[Condition],
    ready: bool,
    reason: &str,
    message: String,
    observed_generation: Option<i64>,
) -> Condition {
    let status = if ready { "True" } else { "False" }.to_string();
    let prev = existing.iter().find(|c| c.type_ == "Ready");
    let last_transition_time = prev
        .filter(|c| c.status == status)
        .and_then(|c| c.last_transition_time.clone())
        .unwrap_or_else(|| {
            OffsetDateTime::now_utc()
                .format(&Rfc3339)
                .unwrap_or_else(|_| "1970-01-01T00:00:00Z".to_string())
        });
    Condition {
        type_: "Ready".to_string(),
        status,
        reason: reason.to_string(),
        message: Some(message),
        last_transition_time: Some(last_transition_time),
        observed_generation,
    }
}

/// Validates a Kubernetes resource quantity string (e.g. `500m`, `2`, `1.5`, `256Mi`, `1Gi`).
pub fn is_valid_quantity(raw: &str) -> bool {
    let s = raw.trim();
    if s.is_empty() {
        return false;
    }
    let bytes = s.as_bytes();
    let mut idx = 0;
    if bytes[idx] == b'+' || bytes[idx] == b'-' {
        if bytes[idx] == b'-' {
            return false; // Negative resource limits/quotas are invalid.
        }
        idx += 1;
    }
    let num_start = idx;
    let mut saw_digit = false;
    let mut saw_dot = false;
    while idx < bytes.len() {
        match bytes[idx] {
            b'0'..=b'9' => {
                saw_digit = true;
                idx += 1;
            }
            b'.' if !saw_dot => {
                saw_dot = true;
                idx += 1;
            }
            _ => break,
        }
    }
    if !saw_digit || idx == num_start {
        return false;
    }
    let suffix = &s[idx..];
    if suffix.is_empty() {
        return true;
    }
    if matches!(
        suffix,
        "n" | "u"
            | "m"
            | "k"
            | "M"
            | "G"
            | "T"
            | "P"
            | "E"
            | "Ki"
            | "Mi"
            | "Gi"
            | "Ti"
            | "Pi"
            | "Ei"
    ) {
        return true;
    }
    // Scientific notation suffix e.g. `1e3` or `1E-3`.
    if let Some(exp) = suffix
        .strip_prefix('e')
        .or_else(|| suffix.strip_prefix('E'))
    {
        let exp = exp
            .strip_prefix('+')
            .or_else(|| exp.strip_prefix('-'))
            .unwrap_or(exp);
        return !exp.is_empty() && exp.bytes().all(|b| b.is_ascii_digit());
    }
    false
}
