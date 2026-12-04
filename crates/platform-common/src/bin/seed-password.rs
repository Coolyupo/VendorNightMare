//! Dev helper emitting an `akuma-credentials/user-<username>` Secret YAML hashed with
//! `platform-common::password` so `task-003` can test local login before `task-002` ships (m8).

use std::io::{self, Read};

use anyhow::{bail, Context, Result};
use clap::Parser;
use platform_common::password::{build_credential_secret, hash_password};

#[derive(Debug, Parser)]
#[command(
    name = "seed-password",
    about = "Emit a Kubernetes Secret manifest in akuma-credentials with an Argon2id PHC hash"
)]
struct Args {
    /// Local username (`User.metadata.name`).
    username: String,
    /// Plaintext password (omit and pass --password-stdin to avoid shell history).
    password: Option<String>,
    /// Read password from stdin (trims trailing newline).
    #[arg(long)]
    password_stdin: bool,
}

fn main() -> Result<()> {
    let args = Args::parse();
    let plaintext = if args.password_stdin {
        let mut buf = String::new();
        io::stdin()
            .read_to_string(&mut buf)
            .context("failed to read password from stdin")?;
        buf.trim_end_matches(['\r', '\n']).to_string()
    } else if let Some(pw) = args.password {
        pw
    } else {
        bail!("provide <password> or --password-stdin");
    };

    let phc = hash_password(&plaintext)?;
    let secret = build_credential_secret(&args.username, &phc)?;
    let yaml = serde_yaml_ng::to_string(&secret)?;
    print!("{yaml}");
    Ok(())
}
