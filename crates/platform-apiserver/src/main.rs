use anyhow::Result;
use clap::{Parser, Subcommand};
use platform_apiserver::{server, GROUPS};
use platform_common::{k8s::create_kube_client, tls::*};
#[derive(Parser)]
struct Cli {
    #[command(subcommand)]
    command: Option<Command>,
    #[arg(long, env = "TLS_DIR", default_value = "/var/run/platform/tls")]
    tls_dir: std::path::PathBuf,
    #[arg(long, env = "HTTPS_PORT", default_value_t = 8443)]
    port: u16,
    #[arg(long, env = "HEALTH_PORT", default_value_t = 8081)]
    health_port: u16,
}
#[derive(Subcommand)]
enum Command {
    Serve,
    BootstrapCerts,
}
#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();
    platform_common::tracing_init::init_tracing("info");
    let client = create_kube_client().await?;
    match cli.command.unwrap_or(Command::Serve) {
        Command::Serve => server::run(client, cli.tls_dir, cli.port, cli.health_port).await?,
        Command::BootstrapCerts => {
            let ca = ensure_default_ca(&client).await?;
            let dns = "platform-apiserver.platform-system.svc";
            ensure_serving_cert_secret(
                &KubeSecretStore::new(client.clone()),
                &ca,
                "platform-system",
                "platform-apiserver-tls",
                dns,
                &[dns.into(), format!("{dns}.cluster.local")],
            )
            .await?;
            for group in GROUPS {
                inject_apiservice_ca_bundle(&client, &format!("v1alpha1.{group}"), &ca.cert_pem)
                    .await?;
            }
        }
    }
    Ok(())
}
