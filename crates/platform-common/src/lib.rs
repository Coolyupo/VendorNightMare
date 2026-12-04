//! Shared infrastructure for `platform-controller`, `platform-apiserver`, and `platform-gateway`:
//! - `identity`: canonical naming guards (`akuma:` prefix, `system:` hard-deny, session token hashing)
//! - `password`: shared Argon2id PHC hashing/verification and `akuma-credentials` Secret contract
//! - `tls`: race-safe self-built CA bootstrapper, leaf cert renewal, `caBundle` injection, and `rustls` hot reloader
//! - `k8s`: Kubernetes client builder
//! - `tracing_init`: structured tracing initialization

pub mod identity;
pub mod k8s;
pub mod password;
pub mod tls;
pub mod tracing_init;
