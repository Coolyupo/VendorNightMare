//! Structured tracing setup shared across all platform services.

use tracing_subscriber::EnvFilter;

/// Initializes `tracing_subscriber`.
///
/// Controlled via:
/// - `RUST_LOG` (defaults to `info`)
/// - `AKUMA_LOG_FORMAT` (`json` for structured JSON logs, anything else for compact text)
pub fn init_tracing(default_filter: &str) {
    let filter =
        EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new(default_filter));

    let format = std::env::var("AKUMA_LOG_FORMAT").unwrap_or_default();
    if format.eq_ignore_ascii_case("json") {
        let _ = tracing_subscriber::fmt()
            .with_env_filter(filter)
            .json()
            .try_init();
    } else {
        let _ = tracing_subscriber::fmt()
            .with_env_filter(filter)
            .compact()
            .try_init();
    }
}
