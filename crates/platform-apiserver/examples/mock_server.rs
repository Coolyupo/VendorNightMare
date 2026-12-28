//! Loopback-only test server. Arguments are the fixture directory and a port-file path.
#[path = "../tests/support/mod.rs"]
mod support;
use anyhow::{Context, Result};
use platform_apiserver::{server::Snapshot, Backend};
use tokio::net::TcpListener;
#[tokio::main]
async fn main() -> Result<()> {
    let mut args = std::env::args_os().skip(1);
    let dir = std::path::PathBuf::from(args.next().context("expected TLS directory")?);
    let port_file = args.next().context("expected port file")?;
    let snapshot = Snapshot::new(
        &std::fs::read(dir.join("server.crt"))?,
        &std::fs::read(dir.join("server.key"))?,
        Some(&support::config(&std::fs::read_to_string(
            dir.join("ca.crt"),
        )?)),
    )?;
    let db = Backend::new(support::client().0);
    let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
    std::fs::write(port_file, listener.local_addr()?.port().to_string())?;
    loop {
        let (stream, _) = listener.accept().await?;
        let db = db.clone();
        let snapshot = snapshot.clone();
        tokio::spawn(async move {
            let _ = snapshot.serve(stream, db).await;
        });
    }
}
