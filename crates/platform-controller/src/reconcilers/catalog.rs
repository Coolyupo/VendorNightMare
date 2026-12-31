//! Service Catalog reconcilers (S4, 4b).
//!
//! - `CatalogSource`: syncs a classic HTTP(S) Helm repository into digest-pinned `CatalogTemplate`s.
//! - `CatalogRelease`: renders a pinned chart with `helm template` and Server-Side Applies the result
//!   while impersonating the release namespace's `akuma-catalog-deployer` ServiceAccount, so a chart
//!   can never do more than that ServiceAccount's RBAC allows.

use std::cmp::Ordering as VersionOrder;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use anyhow::Context as _;
use base64::Engine as _;
use bytes::Bytes;
use futures_util::{stream, StreamExt};
use http::{header, HeaderValue, Request, Uri};
use http_body_util::{BodyExt, Empty, Limited};
use hyper_rustls::HttpsConnector;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::rt::TokioExecutor;
use k8s_openapi::api::core::v1::{Namespace, Secret};
use k8s_openapi::apimachinery::pkg::apis::meta::v1::OwnerReference;
use kube::api::{
    Api, DeleteParams, DynamicObject, ListParams, Patch, PatchParams, Preconditions,
    PropagationPolicy,
};
use kube::client::Body;
use kube::core::GroupVersionKind;
use kube::discovery::{self, ApiResource, Scope};
use kube::error::DiscoveryError;
use kube::runtime::controller::{Action, Config as ControllerConfig, Controller};
use kube::runtime::{reflector, watcher, WatchStreamExt};
use kube::{Client, Resource, ResourceExt};
use platform_api_types::catalog::{
    CatalogChartDetail, CatalogChartDetailSpec, CatalogRelease, CatalogSource, CatalogTemplate,
    CatalogTemplateSpec, DeployedResourceRef, Maintainer, ReleasePhase,
};
use platform_api_types::common::{Condition, CREDENTIALS_NAMESPACE, TENANT_LABEL_KEY};
use serde::{de::DeserializeOwned, Deserialize};
use serde_json::{json, Value};
use serde_yaml_ng::Value as Yaml;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::signal::unix::{signal, SignalKind};

/// ServiceAccount every managed namespace provides for catalog deployments (S4, created by `task-006`).
const DEPLOYER_SERVICE_ACCOUNT: &str = "akuma-catalog-deployer";
const RELEASE_UID_LABEL: &str = "catalog.akuma.io/release-uid";
const FINALIZER: &str = "catalog.akuma.io/cleanup";
const SOURCE_FIELD_MANAGER: &str = "akuma-catalog-source";
const READY: &str = "Ready";
const SYNCING: &str = "Syncing";
const PAUSED: &str = "Paused";

const MAX_INDEX_BYTES: usize = 32 << 20;
const MAX_ARCHIVE_BYTES: usize = 20 << 20;
const MAX_UNPACKED_BYTES: usize = 32 << 20;
const MAX_SCHEMA_BYTES: usize = 256 << 10;
const MAX_README_BYTES: usize = 128 << 10;
const MAX_VALUES_BYTES: usize = 512 << 10;
const MAX_RENDERED_BYTES: usize = 8 << 20;
const MAX_HELM_STDERR_BYTES: usize = 64 << 10;
const MAX_CHART_VERSIONS: usize = 5000;
const VERSIONS_PER_CHART: usize = 10;
const MAX_MESSAGE_CHARS: usize = 4096;
const MAX_REDIRECTS: usize = 5;
const DOWNLOAD_CONCURRENCY: usize = 4;
const RECONCILE_CONCURRENCY: u16 = 4;
const HTTP_TIMEOUT: Duration = Duration::from_secs(60);
const HELM_TIMEOUT: Duration = Duration::from_secs(60);
const RETRY: Duration = Duration::from_secs(60);
const ERROR_RETRY: Duration = Duration::from_secs(10);
/// Below the default 30 s pod termination grace period.
const SHUTDOWN_GRACE: Duration = Duration::from_secs(20);
const CLEANUP_POLL: Duration = Duration::from_secs(5);

// ---------------------------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------------------------

pub struct CatalogConfig {
    pub helm_binary: PathBuf,
}

impl CatalogConfig {
    /// `AKUMA_HELM_BIN` overrides the checksum-verified binary baked into the controller image.
    pub fn from_env() -> Self {
        Self {
            helm_binary: std::env::var_os("AKUMA_HELM_BIN")
                .map_or_else(|| PathBuf::from("/usr/local/bin/helm"), PathBuf::from),
        }
    }
}

struct Ctx {
    client: Client,
    http: Fetcher,
    helm: PathBuf,
}

/// Runs both catalog controllers until a shutdown signal arrives.
pub async fn run(client: Client, config: CatalogConfig) -> anyhow::Result<()> {
    let ctx = Arc::new(Ctx {
        http: Fetcher::new()?,
        helm: config.helm_binary,
        client: client.clone(),
    });
    let sources = controller(Api::<CatalogSource>::all(client.clone()))
        .run(
            |source, ctx| async move { reconcile_source(&ctx, &source.name_any()).await },
            retry_later,
            ctx.clone(),
        )
        .for_each(|result| async move {
            if let Err(error) = result {
                tracing::debug!(%error, "CatalogSource controller event");
            }
        });
    let releases = controller(Api::<CatalogRelease>::all(client))
        .run(
            |release, ctx| async move {
                let namespace = release.namespace().unwrap_or_default();
                reconcile_release(&ctx, &namespace, &release.name_any()).await
            },
            retry_later,
            ctx,
        )
        .for_each(|result| async move {
            if let Err(error) = result {
                tracing::debug!(%error, "CatalogRelease controller event");
            }
        });
    // The controllers drain on their own, except while the API server has never been reachable.
    // Interrupting a deployment is safe: its inventory is recorded before anything is applied.
    let mut terminate = signal(SignalKind::terminate())?;
    let deadline = async {
        tokio::select! {
            _ = terminate.recv() => {}
            _ = tokio::signal::ctrl_c() => {}
        }
        tokio::time::sleep(SHUTDOWN_GRACE).await;
    };
    tokio::select! {
        _ = async { tokio::join!(sources, releases) } => {}
        () = deadline => tracing::warn!("catalog controllers did not drain in time; exiting"),
    }
    Ok(())
}

/// Triggers only on spec changes and deletion, so our own status writes never re-trigger a reconcile.
fn controller<K>(api: Api<K>) -> Controller<K>
where
    K: Resource<DynamicType = ()>
        + Clone
        + std::fmt::Debug
        + serde::de::DeserializeOwned
        + Send
        + Sync
        + 'static,
{
    let (reader, writer) = reflector::store();
    let changes = watcher(api, watcher::Config::default())
        .default_backoff()
        .reflect(writer)
        .applied_objects()
        .predicate_filter(spec_or_deletion::<K>, Default::default());
    Controller::for_stream(changes, reader)
        .with_config(ControllerConfig::default().concurrency(RECONCILE_CONCURRENCY))
        .shutdown_on_signal()
}

fn spec_or_deletion<K: Resource>(object: &K) -> Option<u64> {
    let mut hasher = DefaultHasher::new();
    object.meta().generation.hash(&mut hasher);
    object.meta().deletion_timestamp.is_some().hash(&mut hasher);
    Some(hasher.finish())
}

fn retry_later<K: Resource<DynamicType = ()>>(
    object: Arc<K>,
    failure: &Failure,
    _: Arc<Ctx>,
) -> Action {
    tracing::warn!(kind = %K::kind(&()), name = %object.name_any(), %failure, "catalog reconcile failed; retrying");
    Action::requeue(ERROR_RETRY)
}

/// A diagnosable failure: `reason` and `message` are surfaced verbatim in `status.conditions`.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Failure {
    reason: &'static str,
    message: String,
}

impl Failure {
    fn new(reason: &'static str, message: impl Into<String>) -> Self {
        Self {
            reason,
            message: message.into(),
        }
    }

    fn kube(action: &str, error: &kube::Error) -> Self {
        Self::new(
            "KubernetesError",
            format!("{action}: {}", kube_message(error)),
        )
    }
}

impl std::fmt::Display for Failure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.reason, self.message)
    }
}

impl std::error::Error for Failure {}

fn kube_message(error: &kube::Error) -> String {
    match error {
        kube::Error::Api(status) if !status.message.is_empty() => status.message.clone(),
        other => error_chain(other),
    }
}

fn error_chain(error: &dyn std::error::Error) -> String {
    let mut text = error.to_string();
    let mut source = error.source();
    while let Some(inner) = source {
        let inner_text = inner.to_string();
        if !text.contains(&inner_text) {
            text = format!("{text}: {inner_text}");
        }
        source = inner.source();
    }
    text
}

fn api_code(error: &kube::Error) -> Option<u16> {
    match error {
        kube::Error::Api(status) => Some(status.code),
        _ => None,
    }
}

fn truncate(text: &str, max_chars: usize) -> String {
    match text.char_indices().nth(max_chars) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.to_string(),
    }
}

fn now() -> String {
    time::OffsetDateTime::now_utc()
        .replace_nanosecond(0)
        .unwrap_or_else(|_| time::OffsetDateTime::now_utc())
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_default()
}

/// Sets one condition, keeping `lastTransitionTime` while its `status` is unchanged.
fn set_condition(
    conditions: &mut Vec<Condition>,
    type_: &str,
    status: bool,
    reason: &str,
    message: &str,
    generation: Option<i64>,
) {
    let status = if status { "True" } else { "False" };
    let since = conditions
        .iter()
        .find(|c| c.type_ == type_ && c.status == status)
        .and_then(|c| c.last_transition_time.clone())
        .unwrap_or_else(now);
    let condition = Condition {
        type_: type_.to_string(),
        status: status.to_string(),
        reason: reason.to_string(),
        message: Some(truncate(message, MAX_MESSAGE_CHARS)),
        last_transition_time: Some(since),
        observed_generation: generation,
    };
    match conditions.iter_mut().find(|c| c.type_ == type_) {
        Some(existing) => *existing = condition,
        None => conditions.push(condition),
    }
}

// ---------------------------------------------------------------------------------------------
// Helm repository access
// ---------------------------------------------------------------------------------------------

/// Size- and time-bounded HTTP(S) GET client with controlled redirects.
struct Fetcher {
    client: hyper_util::client::legacy::Client<HttpsConnector<HttpConnector>, Empty<Bytes>>,
}

/// Repository credentials, only ever sent to the configured source's origin.
struct RepositoryAuth {
    origin: (String, String, u16),
    header: HeaderValue,
}

impl Fetcher {
    fn new() -> anyhow::Result<Self> {
        let mut tcp = HttpConnector::new();
        tcp.enforce_http(false);
        tcp.set_connect_timeout(Some(Duration::from_secs(10)));
        let connector = hyper_rustls::HttpsConnectorBuilder::new()
            .with_native_roots()
            .context("failed to load system CA certificates for Helm repositories")?
            .https_or_http()
            .enable_http1()
            .wrap_connector(tcp);
        Ok(Self {
            client: hyper_util::client::legacy::Client::builder(TokioExecutor::new())
                .build(connector),
        })
    }

    async fn get(
        &self,
        url: &Uri,
        auth: Option<&RepositoryAuth>,
        limit: usize,
    ) -> Result<Bytes, Failure> {
        tokio::time::timeout(HTTP_TIMEOUT, self.follow(url, auth, limit))
            .await
            .unwrap_or_else(|_| {
                Err(Failure::new(
                    "DownloadFailed",
                    format!("GET {} timed out", display_url(url)),
                ))
            })
    }

    async fn follow(
        &self,
        url: &Uri,
        auth: Option<&RepositoryAuth>,
        limit: usize,
    ) -> Result<Bytes, Failure> {
        let mut url = url.clone();
        for _ in 0..=MAX_REDIRECTS {
            let failed = |detail: String| {
                Failure::new(
                    "DownloadFailed",
                    format!("GET {}: {detail}", display_url(&url)),
                )
            };
            let mut request = Request::get(url.clone())
                .header(header::USER_AGENT, "akuma-platform-controller")
                .body(Empty::new())
                .map_err(|_| failed("could not build HTTP request".into()))?;
            if let Some(auth) = auth.filter(|a| origin(&url).as_ref() == Some(&a.origin)) {
                request
                    .headers_mut()
                    .insert(header::AUTHORIZATION, auth.header.clone());
            }
            let response = self.client.request(request).await.map_err(|e| {
                failed(
                    if e.is_connect() {
                        "connection failed"
                    } else {
                        "HTTP request failed"
                    }
                    .into(),
                )
            })?;
            let status = response.status();
            if status.is_redirection() {
                let location = response
                    .headers()
                    .get(header::LOCATION)
                    .and_then(|v| v.to_str().ok())
                    .ok_or_else(|| failed(format!("{status} without a usable Location")))?;
                let next = resolve_url(&url, location)?;
                if url.scheme_str() == Some("https") && next.scheme_str() != Some("https") {
                    return Err(failed("refusing redirect from https to http".into()));
                }
                url = next;
                continue;
            }
            if status != http::StatusCode::OK {
                return Err(failed(format!("server returned {status}")));
            }
            return Limited::new(response.into_body(), limit)
                .collect()
                .await
                .map(|body| body.to_bytes())
                .map_err(|e| {
                    if e.is::<http_body_util::LengthLimitError>() {
                        failed(format!("response exceeds {limit} bytes"))
                    } else {
                        failed("could not read HTTP response body".into())
                    }
                });
        }
        Err(Failure::new(
            "DownloadFailed",
            format!("GET {}: too many redirects", display_url(&url)),
        ))
    }
}

fn origin(url: &Uri) -> Option<(String, String, u16)> {
    let scheme = url.scheme_str()?.to_ascii_lowercase();
    let port = url
        .port_u16()
        .unwrap_or(if scheme == "https" { 443 } else { 80 });
    Some((scheme, url.host()?.to_ascii_lowercase(), port))
}

/// URL without its query string, which may carry signed-download secrets.
fn display_url(url: &Uri) -> String {
    format!(
        "{}://{}{}",
        url.scheme_str().unwrap_or_default(),
        url.authority().map_or("", |a| a.as_str()),
        url.path()
    )
}

fn parse_http_url(text: &str) -> Result<Uri, Failure> {
    // Never echo the raw text: it may embed credentials.
    let invalid = |detail: &str| Failure::new("InvalidURL", detail.to_string());
    let url: Uri = text
        .parse()
        .map_err(|_| invalid("URL cannot be parsed as an absolute http(s) URL"))?;
    if !matches!(url.scheme_str(), Some("http" | "https")) {
        return Err(invalid("only http:// and https:// URLs are supported"));
    }
    match url.authority() {
        Some(a) if a.as_str().contains('@') => Err(invalid(
            "credentials embedded in a URL are not supported; use spec.authSecretRef",
        )),
        Some(a) if !a.host().is_empty() => Ok(url),
        _ => Err(invalid("URL has no host")),
    }
}

/// Resolves a chart URL or redirect target against `base` (RFC 3986, http/https only).
fn resolve_url(base: &Uri, reference: &str) -> Result<Uri, Failure> {
    let reference = reference.split('#').next().unwrap_or_default();
    let has_scheme = reference
        .split(['/', '?'])
        .next()
        .is_some_and(|first| first.contains(':'));
    if has_scheme {
        return parse_http_url(reference);
    }
    let scheme = base.scheme_str().unwrap_or_default();
    if reference.starts_with("//") {
        return parse_http_url(&format!("{scheme}:{reference}"));
    }
    let authority = base.authority().map_or("", |a| a.as_str());
    let (path, query) = match reference.split_once('?') {
        Some((path, query)) => (path, Some(query)),
        None => (reference, base.query()),
    };
    let joined = if path.starts_with('/') {
        path.to_string()
    } else {
        let directory = base.path().rsplit_once('/').map_or("", |(dir, _)| dir);
        format!("{directory}/{path}")
    };
    let mut segments: Vec<&str> = Vec::new();
    for segment in joined.split('/').skip(1) {
        match segment {
            "." => {}
            ".." => {
                segments.pop();
            }
            other => segments.push(other),
        }
    }
    let query = query.map(|q| format!("?{q}")).unwrap_or_default();
    parse_http_url(&format!(
        "{scheme}://{authority}/{}{query}",
        segments.join("/")
    ))
}

fn index_url(source_url: &str) -> Result<Uri, Failure> {
    let base = parse_http_url(source_url)?;
    let query = base.query().map(|q| format!("?{q}")).unwrap_or_default();
    parse_http_url(&format!(
        "{}/index.yaml{query}",
        display_url(&base).trim_end_matches('/')
    ))
}

/// Accepts `authSecretRef` Secrets holding `username` + `password` (basic) or `token` (bearer).
fn auth_header(secret: &Secret) -> Result<HeaderValue, Failure> {
    let field = |key: &str| {
        secret
            .data
            .as_ref()
            .and_then(|data| data.get(key))
            .and_then(|value| std::str::from_utf8(&value.0).ok())
    };
    let value = match (field("username"), field("password"), field("token")) {
        (Some(user), Some(password), _) => format!(
            "Basic {}",
            base64::engine::general_purpose::STANDARD.encode(format!("{user}:{password}"))
        ),
        (_, _, Some(token)) => format!("Bearer {}", token.trim()),
        _ => {
            return Err(Failure::new(
                "InvalidCredentials",
                "auth Secret must contain `username` and `password`, or `token`",
            ))
        }
    };
    let mut header = HeaderValue::from_str(&value).map_err(|_| {
        Failure::new(
            "InvalidCredentials",
            "auth Secret contains characters not allowed in an HTTP header",
        )
    })?;
    header.set_sensitive(true);
    Ok(header)
}

#[derive(Deserialize)]
struct RawIndex {
    #[serde(default)]
    entries: Option<BTreeMap<String, Yaml>>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IndexEntry {
    name: String,
    version: String,
    #[serde(default)]
    digest: Option<String>,
    #[serde(default)]
    urls: Option<Vec<String>>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    icon: Option<String>,
    #[serde(default, rename = "type")]
    chart_type: Option<String>,
    #[serde(default)]
    annotations: Option<BTreeMap<String, String>>,
}

/// One digest-pinned chart version advertised by a repository.
#[derive(Clone, Debug)]
struct ChartVersion {
    chart: String,
    version: String,
    digest: String,
    url: Uri,
    entry: IndexEntry,
    metadata: IndexMetadata,
}

#[derive(Clone, Debug, Default)]
struct IndexMetadata {
    app_version: Option<String>,
    created: Option<String>,
    kube_version: Option<String>,
    home: Option<String>,
    sources: Vec<String>,
    maintainers: Vec<Maintainer>,
}

impl IndexMetadata {
    fn read(entry: &Yaml) -> Self {
        let scalar = |key: &str| match entry.get(key)? {
            Yaml::String(text) => Some(text.clone()),
            Yaml::Number(number) => Some(number.to_string()),
            _ => None,
        };
        let strings = |key: &str| {
            entry
                .get(key)
                .and_then(Yaml::as_sequence)
                .into_iter()
                .flatten()
        };
        Self {
            app_version: scalar("appVersion").and_then(|s| metadata_text(&s, 128)),
            kube_version: scalar("kubeVersion").and_then(|s| metadata_text(&s, 256)),
            created: entry["created"]
                .as_str()
                .filter(|date| {
                    time::OffsetDateTime::parse(
                        date,
                        &time::format_description::well_known::Rfc3339,
                    )
                    .is_ok()
                })
                .map(str::to_owned),
            home: metadata_url(&entry["home"]),
            sources: strings("sources")
                .filter_map(metadata_url)
                .take(20)
                .collect(),
            maintainers: strings("maintainers")
                .filter_map(|record| {
                    Some(Maintainer {
                        name: metadata_text(record["name"].as_str()?, 256)?,
                        email: record["email"].as_str().and_then(|s| metadata_text(s, 256)),
                        url: metadata_url(&record["url"]),
                    })
                })
                .take(20)
                .collect(),
        }
    }
}

fn metadata_text(text: &str, max: usize) -> Option<String> {
    let text = text.trim();
    (!text.is_empty()).then(|| text.chars().take(max).collect())
}

fn metadata_url(value: &Yaml) -> Option<String> {
    let text = value.as_str()?;
    (text.len() <= 2048 && parse_http_url(text).is_ok()).then(|| text.to_owned())
}

#[derive(Clone, Debug)]
struct ChartProblem {
    chart: String,
    version: Option<String>,
    position: Option<usize>,
    detail: String,
}

impl std::fmt::Display for ChartProblem {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", diagnostic_label(&self.chart))?;
        if let Some(version) = &self.version {
            write!(f, " {}", diagnostic_label(version))?;
        }
        if let Some(position) = self.position {
            write!(f, "[{position}]")?;
        }
        write!(f, ": {}", self.detail)
    }
}

fn diagnostic_label(text: &str) -> String {
    // Index fields are untrusted and sometimes contain full URLs rather than chart identifiers.
    let label = text.split(['?', '#']).next().unwrap_or_default();
    if label.contains('@') {
        return "[redacted]".to_string();
    }
    truncate(label, 250)
}

/// A repository index: usable chart versions plus a description of every unusable entry.
struct RepositoryIndex {
    charts: Vec<ChartVersion>,
    problems: Vec<ChartProblem>,
}

fn parse_index(bytes: &[u8], index_url: &Uri) -> Result<RepositoryIndex, Failure> {
    let raw: RawIndex = serde_yaml_ng::from_slice(bytes).map_err(|err| {
        let location = err
            .location()
            .map(|at| format!(" at line {}, column {}", at.line(), at.column()))
            .unwrap_or_default();
        Failure::new(
            "InvalidIndex",
            format!("index.yaml is not a valid repository index{location}"),
        )
    })?;
    let entries = raw
        .entries
        .ok_or_else(|| Failure::new("InvalidIndex", "index.yaml has no `entries`"))?;
    let mut charts = Vec::new();
    let mut problems = Vec::new();
    let mut seen = BTreeSet::new();
    for (key, versions) in entries {
        let versions = match versions {
            Yaml::Null => continue,
            Yaml::Sequence(versions) => versions,
            _ => {
                problems.push(ChartProblem {
                    chart: key,
                    version: None,
                    position: None,
                    detail: "expected a list of versions".into(),
                });
                continue;
            }
        };
        for (position, value) in versions.into_iter().enumerate() {
            let chart = value["name"]
                .as_str()
                .filter(|name| !name.is_empty())
                .unwrap_or(&key)
                .to_owned();
            let version = value["version"].as_str().map(str::to_owned);
            match parse_entry(value, index_url) {
                Ok(Some(chart)) => {
                    let identity = (
                        chart.chart.clone(),
                        chart.version.clone(),
                        chart.digest.clone(),
                    );
                    if seen.insert(identity) {
                        charts.push(chart);
                    }
                }
                Ok(None) => {}
                Err(detail) => problems.push(ChartProblem {
                    chart,
                    version,
                    position: Some(position),
                    detail,
                }),
            }
        }
    }
    Ok(RepositoryIndex { charts, problems })
}

/// `Ok(None)` skips library charts, which can never be rendered on their own.
fn parse_entry(value: Yaml, index_url: &Uri) -> Result<Option<ChartVersion>, String> {
    let metadata = IndexMetadata::read(&value);
    let entry: IndexEntry =
        serde_yaml_ng::from_value(value).map_err(|_| "invalid chart entry fields".to_string())?;
    if entry.chart_type.as_deref() == Some("library") {
        return Ok(None);
    }
    let printable =
        |s: &str| !s.is_empty() && s.len() <= 250 && s.chars().all(|c| c.is_ascii_graphic());
    if !printable(&entry.name) || !printable(&entry.version) {
        return Err("invalid chart name or version".into());
    }
    let digest = entry.digest.as_deref().unwrap_or_default();
    let digest = digest
        .strip_prefix("sha256:")
        .unwrap_or(digest)
        .to_ascii_lowercase();
    if digest.len() != 64 || !digest.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("no valid SHA-256 digest".into());
    }
    let reference = entry
        .urls
        .as_ref()
        .and_then(|urls| urls.first())
        .ok_or_else(|| "no download URL".to_string())?;
    let url = resolve_url(index_url, reference).map_err(|e| e.message)?;
    Ok(Some(ChartVersion {
        chart: entry.name.clone(),
        version: entry.version.clone(),
        digest,
        url,
        entry,
        metadata,
    }))
}

struct Version<'a> {
    core: [&'a str; 3],
    pre: Option<&'a str>,
}

impl<'a> Version<'a> {
    fn parse(raw: &'a str) -> Option<Self> {
        fn identifiers(text: &str) -> bool {
            text.split('.').all(|id| {
                !id.is_empty() && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            })
        }
        let raw = raw.strip_prefix('v').unwrap_or(raw);
        let (precedence, build) = raw
            .split_once('+')
            .map_or((raw, None), |(v, b)| (v, Some(b)));
        let (core, pre) = precedence
            .split_once('-')
            .map_or((precedence, None), |(v, p)| (v, Some(p)));
        if build.is_some_and(|b| !identifiers(b)) || pre.is_some_and(|p| !identifiers(p)) {
            return None;
        }
        let mut numbers = ["0"; 3];
        for (index, part) in core.split('.').enumerate() {
            if part.is_empty() || !part.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            *numbers.get_mut(index)? = part;
        }
        Some(Self { core: numbers, pre })
    }
}

fn number_order(a: &str, b: &str) -> VersionOrder {
    let a = a.trim_start_matches('0');
    let b = b.trim_start_matches('0');
    a.len().cmp(&b.len()).then_with(|| a.cmp(b))
}

fn version_order(a: &str, b: &str) -> VersionOrder {
    match (Version::parse(a), Version::parse(b)) {
        (Some(a), Some(b)) => a
            .core
            .into_iter()
            .zip(b.core)
            .map(|(a, b)| number_order(a, b))
            .find(|order| *order != VersionOrder::Equal)
            .unwrap_or_else(|| match (a.pre, b.pre) {
                (Some(a), Some(b)) => {
                    let order = a
                        .split('.')
                        .zip(b.split('.'))
                        .map(|(a, b)| {
                            match (
                                a.bytes().all(|b| b.is_ascii_digit()),
                                b.bytes().all(|b| b.is_ascii_digit()),
                            ) {
                                (true, true) => number_order(a, b),
                                (true, false) => VersionOrder::Less,
                                (false, true) => VersionOrder::Greater,
                                (false, false) => a.cmp(b),
                            }
                        })
                        .find(|order| *order != VersionOrder::Equal);
                    order.unwrap_or_else(|| a.split('.').count().cmp(&b.split('.').count()))
                }
                (None, Some(_)) => VersionOrder::Greater,
                (Some(_), None) => VersionOrder::Less,
                (None, None) => VersionOrder::Equal,
            }),
        (Some(_), None) => VersionOrder::Greater,
        (None, Some(_)) => VersionOrder::Less,
        (None, None) => a.cmp(b),
    }
}

/// Opened repository of one `CatalogSource`.
struct Repository<'a> {
    http: &'a Fetcher,
    auth: Option<RepositoryAuth>,
    index: RepositoryIndex,
}

impl<'a> Repository<'a> {
    async fn open(ctx: &'a Ctx, source: &CatalogSource) -> Result<Self, Failure> {
        let url = index_url(&source.spec.url)?;
        let auth = match &source.spec.auth_secret_ref {
            None => None,
            Some(reference) => {
                if reference.namespace != CREDENTIALS_NAMESPACE {
                    return Err(Failure::new(
                        "InvalidCredentials",
                        format!("authSecretRef.namespace must be {CREDENTIALS_NAMESPACE}"),
                    ));
                }
                let secret = Api::<Secret>::namespaced(ctx.client.clone(), CREDENTIALS_NAMESPACE)
                    .get(&reference.name)
                    .await
                    .map_err(|e| {
                        Failure::new(
                            "CredentialsUnavailable",
                            format!(
                                "reading Secret {CREDENTIALS_NAMESPACE}/{}: {}",
                                reference.name,
                                kube_message(&e)
                            ),
                        )
                    })?;
                Some(RepositoryAuth {
                    origin: origin(&url)
                        .ok_or_else(|| Failure::new("InvalidURL", "URL has no host"))?,
                    header: auth_header(&secret)?,
                })
            }
        };
        let bytes = ctx.http.get(&url, auth.as_ref(), MAX_INDEX_BYTES).await?;
        let index = blocking(move || parse_index(&bytes, &url)).await?;
        Ok(Self {
            http: &ctx.http,
            auth,
            index,
        })
    }

    /// Downloads a chart archive and verifies it against the pinned digest.
    async fn archive(&self, chart: &ChartVersion) -> Result<Bytes, Failure> {
        let bytes = self
            .http
            .get(&chart.url, self.auth.as_ref(), MAX_ARCHIVE_BYTES)
            .await?;
        let actual = hex::encode(Sha256::digest(&bytes));
        if actual != chart.digest {
            return Err(Failure::new(
                "DigestMismatch",
                format!(
                    "archive digest {actual} does not match index digest {}",
                    chart.digest
                ),
            ));
        }
        Ok(bytes)
    }
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, Failure> + Send + 'static,
) -> Result<T, Failure> {
    tokio::task::spawn_blocking(work)
        .await
        .unwrap_or_else(|e| Err(Failure::new("InternalError", e.to_string())))
}

// ---------------------------------------------------------------------------------------------
// Chart archive (.tgz) reading: in memory only, nothing is ever unpacked to disk
// ---------------------------------------------------------------------------------------------

#[derive(Default)]
struct ChartContent {
    schema: Option<Value>,
    readme: Option<String>,
    readme_truncated: bool,
    default_values: Option<String>,
    default_values_omitted: bool,
}

/// Extracts only regular files directly below the chart root, without writing to disk.
fn read_chart_content(archive: &[u8]) -> Result<ChartContent, Failure> {
    let tar = gunzip(archive, MAX_UNPACKED_BYTES)
        .map_err(|detail| Failure::new("InvalidArchive", detail))?;
    let mut content = ChartContent::default();
    let mut rest = tar.as_slice();
    let (mut saw_schema, mut saw_readme, mut saw_values) = (false, false, false);
    while rest.len() >= 512 && rest[..512].iter().any(|b| *b != 0) {
        let (head, body) = rest.split_at(512);
        let size = tar_number(&head[124..136])
            .filter(|size| *size <= body.len())
            .ok_or_else(|| Failure::new("InvalidArchive", "corrupt tar header"))?;
        let mut name = tar_text(&head[..100]);
        // POSIX ustar stores part of the path in the prefix field. GNU uses that space differently.
        if &head[257..263] == b"ustar\0" && head[345] != 0 {
            name = format!("{}/{}", tar_text(&head[345..500]), name);
        }
        let name = name.strip_prefix("./").unwrap_or(&name);
        if let Some((root, file)) = name.split_once('/').filter(|(root, _)| !root.is_empty()) {
            if root != "." && root != ".." && matches!(head[156], b'0' | 0) {
                let data = &body[..size];
                if file == "values.schema.json" && !saw_schema {
                    saw_schema = true;
                    if size <= MAX_SCHEMA_BYTES {
                        content.schema = serde_json::from_slice::<Value>(data)
                            .ok()
                            .filter(Value::is_object);
                    }
                } else if file.eq_ignore_ascii_case("README.md") && !saw_readme {
                    saw_readme = true;
                    // Lossy UTF-8 decoding never shortens the input. Read one extra character
                    // to find the boundary without allocating a string for an oversized document.
                    let prefix_len = data.len().min(MAX_README_BYTES + 4);
                    let text = String::from_utf8_lossy(&data[..prefix_len]);
                    let end = text.floor_char_boundary(MAX_README_BYTES.min(text.len()));
                    content.readme_truncated = end < text.len() || prefix_len < data.len();
                    content.readme = Some(text[..end].to_string());
                } else if file == "values.yaml" && !saw_values {
                    saw_values = true;
                    content.default_values = (size <= MAX_VALUES_BYTES)
                        .then(|| std::str::from_utf8(data).ok().map(str::to_owned))
                        .flatten();
                    content.default_values_omitted = content.default_values.is_none();
                }
            }
        }
        if saw_schema && saw_readme && saw_values {
            break;
        }
        rest = body.get(size.div_ceil(512) * 512..).unwrap_or_default();
    }
    Ok(content)
}

fn tar_text(field: &[u8]) -> String {
    let end = field.iter().position(|b| *b == 0).unwrap_or(field.len());
    String::from_utf8_lossy(&field[..end]).into_owned()
}

fn tar_number(field: &[u8]) -> Option<usize> {
    let text = tar_text(field);
    usize::from_str_radix(text.trim(), 8).ok()
}

/// Minimal RFC 1952 reader. Integrity comes from the SHA-256 check done before this is called.
fn gunzip(data: &[u8], limit: usize) -> Result<Vec<u8>, String> {
    let truncated = || "truncated gzip data".to_string();
    if data.len() < 18 || data[..3] != [0x1f, 0x8b, 8] {
        return Err("chart archive is not gzip-compressed".into());
    }
    let flags = data[3];
    let mut start = 10;
    if flags & 4 != 0 {
        let length = data.get(start..start + 2).ok_or_else(truncated)?;
        start += 2 + usize::from(u16::from_le_bytes([length[0], length[1]]));
    }
    for flag in [8, 16] {
        if flags & flag != 0 {
            let field = data.get(start..).ok_or_else(truncated)?;
            start += 1 + field.iter().position(|b| *b == 0).ok_or_else(truncated)?;
        }
    }
    if flags & 2 != 0 {
        start += 2;
    }
    let mut bits = BitReader {
        data: data.get(start..).ok_or_else(truncated)?,
        position: 0,
        buffer: 0,
        count: 0,
    };
    let output = inflate(&mut bits, limit)?;
    let trailer = bits
        .data
        .get(bits.position + 4..bits.position + 8)
        .ok_or_else(truncated)?;
    if trailer != (output.len() as u32).to_le_bytes() {
        return Err("gzip length check failed".into());
    }
    Ok(output)
}

struct BitReader<'a> {
    data: &'a [u8],
    position: usize,
    buffer: u32,
    count: u32,
}

impl BitReader<'_> {
    /// Reads up to 16 bits, least-significant first. Never buffers a whole unread byte.
    fn take(&mut self, wanted: u32) -> Result<usize, String> {
        while self.count < wanted {
            let byte = *self
                .data
                .get(self.position)
                .ok_or("truncated deflate data")?;
            self.position += 1;
            self.buffer |= u32::from(byte) << self.count;
            self.count += 8;
        }
        let value = self.buffer & ((1 << wanted) - 1);
        self.buffer >>= wanted;
        self.count -= wanted;
        Ok(value as usize)
    }
}

/// Canonical Huffman table: number of codes per length, and symbols ordered by code.
struct Huffman {
    counts: [u16; 16],
    symbols: Vec<u16>,
}

impl Huffman {
    fn new(lengths: &[u8]) -> Result<Self, String> {
        let mut counts = [0u16; 16];
        for length in lengths {
            counts[usize::from(*length)] += 1;
        }
        counts[0] = 0;
        let mut available = 1i32;
        let mut offsets = [0u16; 16];
        for length in 1..16 {
            available = (available << 1) - i32::from(counts[length]);
            if available < 0 {
                return Err("invalid deflate code lengths".into());
            }
            offsets[length] = offsets[length - 1] + counts[length - 1];
        }
        let mut symbols = vec![0; lengths.len()];
        for (symbol, length) in lengths.iter().enumerate().filter(|(_, l)| **l != 0) {
            let slot = &mut offsets[usize::from(*length)];
            symbols[usize::from(*slot)] = symbol as u16;
            *slot += 1;
        }
        Ok(Self { counts, symbols })
    }

    fn decode(&self, bits: &mut BitReader<'_>) -> Result<usize, String> {
        let (mut code, mut first, mut index) = (0i32, 0i32, 0i32);
        for length in 1..16 {
            code |= bits.take(1)? as i32;
            let count = i32::from(self.counts[length]);
            if code - count < first {
                return Ok(usize::from(self.symbols[(index + code - first) as usize]));
            }
            index += count;
            first = (first + count) << 1;
            code <<= 1;
        }
        Err("invalid deflate code".into())
    }
}

/// RFC 1951 decompression, bounded by `limit` output bytes.
fn inflate(bits: &mut BitReader<'_>, limit: usize) -> Result<Vec<u8>, String> {
    const LENGTH_BASE: [u16; 29] = [
        3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115,
        131, 163, 195, 227, 258,
    ];
    const LENGTH_EXTRA: [u8; 29] = [
        0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
    ];
    const DISTANCE_BASE: [u16; 30] = [
        1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537,
        2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
    ];
    const CODE_ORDER: [usize; 19] = [
        16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
    ];
    let too_large = || format!("chart archive unpacks to more than {limit} bytes");
    let mut output: Vec<u8> = Vec::new();
    loop {
        let last = bits.take(1)? == 1;
        let (literals, distances) = match bits.take(2)? {
            0 => {
                bits.take(bits.count)?;
                let length = bits.take(16)?;
                if bits.take(16)? != !length & 0xffff {
                    return Err("invalid stored deflate block".into());
                }
                let block = bits
                    .data
                    .get(bits.position..bits.position + length)
                    .ok_or("truncated deflate data")?;
                if output.len() + length > limit {
                    return Err(too_large());
                }
                output.extend_from_slice(block);
                bits.position += length;
                if last {
                    return Ok(output);
                }
                continue;
            }
            1 => {
                let mut lengths = [8u8; 288];
                lengths[144..256].fill(9);
                lengths[256..280].fill(7);
                (Huffman::new(&lengths)?, Huffman::new(&[5; 30])?)
            }
            2 => {
                let literal_count = bits.take(5)? + 257;
                let distance_count = bits.take(5)? + 1;
                let code_count = bits.take(4)? + 4;
                let mut code_lengths = [0u8; 19];
                for position in &CODE_ORDER[..code_count] {
                    code_lengths[*position] = bits.take(3)? as u8;
                }
                let codes = Huffman::new(&code_lengths)?;
                let total = literal_count + distance_count;
                let mut lengths: Vec<u8> = Vec::with_capacity(total);
                while lengths.len() < total {
                    let (value, repeat) = match codes.decode(bits)? {
                        16 => (
                            *lengths.last().ok_or("invalid deflate code lengths")?,
                            3 + bits.take(2)?,
                        ),
                        17 => (0, 3 + bits.take(3)?),
                        18 => (0, 11 + bits.take(7)?),
                        length => (length as u8, 1),
                    };
                    lengths.extend(std::iter::repeat_n(value, repeat));
                }
                if lengths.len() != total {
                    return Err("invalid deflate code lengths".into());
                }
                let (literals, distances) = lengths.split_at(literal_count);
                (Huffman::new(literals)?, Huffman::new(distances)?)
            }
            _ => return Err("invalid deflate block type".into()),
        };
        loop {
            let symbol = literals.decode(bits)?;
            if symbol == 256 {
                break;
            }
            if symbol < 256 {
                if output.len() == limit {
                    return Err(too_large());
                }
                output.push(symbol as u8);
                continue;
            }
            let slot = symbol - 257;
            let base = LENGTH_BASE.get(slot).ok_or("invalid deflate length")?;
            let length = usize::from(*base) + bits.take(u32::from(LENGTH_EXTRA[slot]))?;
            let slot = distances.decode(bits)?;
            let base = DISTANCE_BASE.get(slot).ok_or("invalid deflate distance")?;
            let extra = (slot as u32 / 2).saturating_sub(1);
            let distance = usize::from(*base) + bits.take(extra)?;
            let start = output
                .len()
                .checked_sub(distance)
                .ok_or("invalid deflate distance")?;
            if output.len() + length > limit {
                return Err(too_large());
            }
            for position in start..start + length {
                output.push(output[position]);
            }
        }
        if last {
            return Ok(output);
        }
    }
}

// ---------------------------------------------------------------------------------------------
// CatalogSource reconciler (AC1)
// ---------------------------------------------------------------------------------------------

async fn reconcile_source(ctx: &Ctx, name: &str) -> Result<Action, Failure> {
    let api = Api::<CatalogSource>::all(ctx.client.clone());
    let Some(source) = api
        .get_opt(name)
        .await
        .map_err(|e| Failure::kube("reading CatalogSource", &e))?
    else {
        return Ok(Action::await_change());
    };
    if source.metadata.deletion_timestamp.is_some() {
        // Templates carry an ownerReference and are garbage collected.
        return Ok(Action::await_change());
    }

    let mut status = source.status.clone().unwrap_or_default();
    set_condition(
        &mut status.conditions,
        SYNCING,
        true,
        "Synchronizing",
        "Synchronizing repository index",
        source.metadata.generation,
    );
    api.patch_status(
        name,
        &PatchParams::default(),
        &Patch::Merge(json!({ "status": status })),
    )
    .await
    .map_err(|e| Failure::kube("starting CatalogSource sync", &e))?;

    let outcome = sync_source(ctx, &source).await;
    let count = match source_templates(ctx, name).await {
        Ok(templates) => {
            status.template_count = i32::try_from(templates.len()).unwrap_or(i32::MAX);
            Ok(templates.len())
        }
        Err(failure) => Err(failure),
    };
    let (ready, reason, message) = match (outcome, count) {
        (Ok(problems), Ok(count)) => {
            status.last_sync_time = Some(now());
            if problems.is_empty() {
                (true, "Synced", format!("{count} chart versions available"))
            } else {
                let mut shown: Vec<_> = problems.iter().map(ToString::to_string).collect();
                shown.sort();
                shown.truncate(10);
                (
                    false,
                    "SyncIncomplete",
                    format!(
                        "{} chart entries failed; affected charts kept their existing versions: {}",
                        problems.len(),
                        shown.join("; ")
                    ),
                )
            }
        }
        (Err(failure), _) | (_, Err(failure)) => (false, failure.reason, failure.message),
    };
    set_condition(
        &mut status.conditions,
        SYNCING,
        false,
        "SyncFinished",
        "Repository synchronization finished",
        source.metadata.generation,
    );
    set_condition(
        &mut status.conditions,
        READY,
        ready,
        reason,
        &message,
        source.metadata.generation,
    );
    api.patch_status(
        name,
        &PatchParams::default(),
        &Patch::Merge(json!({ "status": status })),
    )
    .await
    .map_err(|e| Failure::kube("finishing CatalogSource sync", &e))?;
    let interval = source.spec.sync_interval_seconds.max(30).unsigned_abs();
    Ok(Action::requeue(Duration::from_secs(interval)))
}

async fn source_templates(ctx: &Ctx, source: &str) -> Result<Vec<CatalogTemplate>, Failure> {
    let list = Api::<CatalogTemplate>::all(ctx.client.clone())
        .list(&ListParams::default())
        .await
        .map_err(|e| Failure::kube("listing CatalogTemplates", &e))?;
    Ok(list
        .items
        .into_iter()
        .filter(|t| t.spec.source_name == source)
        .collect())
}

async fn release_references(ctx: &Ctx) -> Result<BTreeSet<String>, Failure> {
    let releases = Api::<CatalogRelease>::all(ctx.client.clone())
        .list(&ListParams::default())
        .await
        .map_err(|e| Failure::kube("listing CatalogReleases", &e))?;
    Ok(releases
        .items
        .into_iter()
        .map(|release| release.spec.template_ref.name)
        .collect())
}

struct SelectedVersion<'a> {
    chart: &'a ChartVersion,
    name: String,
    latest: bool,
}

fn select_versions<'a>(
    index: &'a RepositoryIndex,
    source: &str,
    referenced: &BTreeSet<String>,
) -> (Vec<SelectedVersion<'a>>, Vec<ChartProblem>) {
    let mut by_chart: BTreeMap<&str, Vec<&ChartVersion>> = BTreeMap::new();
    for chart in &index.charts {
        by_chart.entry(&chart.chart).or_default().push(chart);
    }
    let mut selected = Vec::new();
    let mut cutoffs = BTreeMap::new();
    for (chart_name, mut entries) in by_chart {
        entries.sort_by(|a, b| version_order(&b.version, &a.version));
        let mut versions = BTreeSet::new();
        for (position, chart) in entries.into_iter().enumerate() {
            let version = chart.version.as_str();
            let regular = versions.len() < VERSIONS_PER_CHART && versions.insert(version);
            if regular && versions.len() == VERSIONS_PER_CHART {
                cutoffs.insert(chart_name, version);
            }
            let name = template_name(source, chart);
            if regular || referenced.contains(&name) {
                selected.push(SelectedVersion {
                    chart,
                    name,
                    latest: position == 0,
                });
            }
        }
    }
    let problems = index
        .problems
        .iter()
        .filter(|problem| {
            !cutoffs
                .get(problem.chart.as_str())
                .zip(problem.version.as_deref())
                .is_some_and(|(cutoff, version)| {
                    version_order(version, cutoff) == VersionOrder::Less
                })
        })
        .cloned()
        .collect();
    (selected, problems)
}

async fn sync_source(ctx: &Ctx, source: &CatalogSource) -> Result<Vec<ChartProblem>, Failure> {
    // Index-level failures leave both sets of published objects untouched.
    let repository = Repository::open(ctx, source).await?;
    let source_name = source.name_any();
    let referenced = release_references(ctx).await?;
    let (selected, mut problems) = select_versions(&repository.index, &source_name, &referenced);
    if selected.len() > MAX_CHART_VERSIONS {
        return Err(Failure::new("IndexTooLarge", format!(
            "repository selects {} chart versions for publication; at most {MAX_CHART_VERSIONS} are supported", selected.len()
        )));
    }
    let existing: HashMap<String, CatalogTemplate> = source_templates(ctx, &source_name)
        .await?
        .into_iter()
        .map(|template| (template.name_any(), template))
        .collect();
    let details_api = Api::<CatalogChartDetail>::all(ctx.client.clone());
    let details: HashMap<String, CatalogChartDetail> = details_api
        .list(&ListParams::default())
        .await
        .map_err(|e| Failure::kube("listing CatalogChartDetails", &e))?
        .items
        .into_iter()
        .filter(|detail| detail.spec.source_name == source_name)
        .map(|detail| (detail.spec.chart.clone(), detail))
        .collect();
    let owner = source
        .controller_owner_ref(&())
        .map(|owner| OwnerReference {
            // blockOwnerDeletion would require RBAC on catalogsources/finalizers.
            block_owner_deletion: None,
            ..owner
        })
        .ok_or_else(|| Failure::new("InternalError", "CatalogSource has no UID"))?;

    let publisher = ChartPublisher {
        templates: Api::all(ctx.client.clone()),
        details: details_api,
        repository: &repository,
        source: &source_name,
        owner: &owner,
    };
    let mut publishing = Vec::with_capacity(selected.len());
    for version in &selected {
        publishing.push(publisher.publish(
            version,
            existing.get(&version.name),
            details.get(&version.chart.chart),
        ));
    }
    let results = stream::iter(publishing)
        .buffer_unordered(DOWNLOAD_CONCURRENCY)
        .collect::<Vec<_>>()
        .await;
    problems.extend(results.into_iter().filter_map(Result::err));

    let wanted: BTreeSet<_> = selected
        .iter()
        .map(|version| version.name.as_str())
        .collect();
    let damaged: BTreeSet<_> = problems
        .iter()
        .map(|problem| problem.chart.as_str())
        .collect();
    let stale: Vec<_> = existing
        .iter()
        .filter(|(name, template)| {
            !wanted.contains(name.as_str()) && !damaged.contains(template.spec.chart.as_str())
        })
        .collect();
    let active: BTreeSet<_> = selected
        .iter()
        .map(|version| version.chart.chart.as_str())
        .collect();
    let detail_candidates: Vec<_> = details
        .values()
        .filter(|detail| {
            !active.contains(detail.spec.chart.as_str())
                && !damaged.contains(detail.spec.chart.as_str())
        })
        .collect();
    if !stale.is_empty() || !detail_candidates.is_empty() {
        // Releases created during publication must be considered before any deletion.
        let referenced = release_references(ctx).await?;
        for (name, template) in stale {
            if !referenced.contains(name) {
                delete_stale(&publisher.templates, name, template.uid()).await?;
            }
        }
        if !detail_candidates.is_empty() {
            let remaining: BTreeSet<_> = source_templates(ctx, &source_name)
                .await?
                .into_iter()
                .map(|template| template.spec.chart)
                .collect();
            for detail in detail_candidates {
                if !remaining.contains(&detail.spec.chart) {
                    delete_stale(&publisher.details, &detail.name_any(), detail.uid()).await?;
                }
            }
        }
    }
    Ok(problems)
}

async fn delete_stale<K>(api: &Api<K>, name: &str, uid: Option<String>) -> Result<(), Failure>
where
    K: Clone + std::fmt::Debug + DeserializeOwned,
{
    let params = DeleteParams {
        preconditions: uid.map(|uid| Preconditions {
            uid: Some(uid),
            resource_version: None,
        }),
        ..DeleteParams::default()
    };
    match api.delete(name, &params).await {
        Ok(_) => Ok(()),
        Err(e) if api_code(&e) == Some(404) => Ok(()),
        Err(e) => Err(Failure::kube("removing a stale catalog object", &e)),
    }
}

struct ChartPublisher<'a> {
    templates: Api<CatalogTemplate>,
    details: Api<CatalogChartDetail>,
    repository: &'a Repository<'a>,
    source: &'a str,
    owner: &'a OwnerReference,
}

impl ChartPublisher<'_> {
    async fn publish(
        &self,
        version: &SelectedVersion<'_>,
        current: Option<&CatalogTemplate>,
        current_detail: Option<&CatalogChartDetail>,
    ) -> Result<(), ChartProblem> {
        let chart = version.chart;
        self.publish_version(version, current, current_detail)
            .await
            .map_err(|failure| ChartProblem {
                chart: chart.chart.clone(),
                version: Some(chart.version.clone()),
                position: None,
                detail: failure.message,
            })
    }

    async fn publish_version(
        &self,
        chosen: &SelectedVersion<'_>,
        current: Option<&CatalogTemplate>,
        current_detail: Option<&CatalogChartDetail>,
    ) -> Result<(), Failure> {
        let chart = chosen.chart;
        let same_template = current.filter(|template| template.spec.digest == chart.digest);
        let same_detail = current_detail.filter(|detail| detail.spec.digest == chart.digest);
        let content = if same_template.is_none() || chosen.latest && same_detail.is_none() {
            let archive = self.repository.archive(chart).await?;
            Some(blocking(move || read_chart_content(&archive)).await?)
        } else {
            None
        };
        let schema = match &content {
            Some(content) => content.schema.clone(),
            None => same_template.and_then(|template| template.spec.values_schema.clone()),
        };
        let entry = &chart.entry;
        let text = |value: Option<&String>, max: usize| {
            value.filter(|v| !v.is_empty()).map(|v| truncate(v, max))
        };
        let detail_name = chart_detail_name(self.source, &chart.chart);
        let metadata = &chart.metadata;
        let mut template = CatalogTemplate::new(
            &chosen.name,
            CatalogTemplateSpec {
                source_name: self.source.to_string(),
                chart: chart.chart.clone(),
                version: chart.version.clone(),
                digest: chart.digest.clone(),
                display_name: chart.chart.clone(),
                category: text(
                    entry.annotations.as_ref().and_then(|a| a.get("category")),
                    128,
                ),
                description: text(entry.description.as_ref(), 1024),
                icon: entry
                    .icon
                    .clone()
                    .filter(|i| i.len() <= 2048 && i.starts_with("https://")),
                values_schema: schema,
                app_version: metadata.app_version.clone(),
                created: metadata.created.clone(),
                kube_version: metadata.kube_version.clone(),
                home: metadata.home.clone(),
                sources: metadata.sources.clone(),
                maintainers: metadata.maintainers.clone(),
                detail_ref: Some(detail_name.clone()),
            },
        );
        let params = PatchParams::apply(SOURCE_FIELD_MANAGER).force();
        if !current.is_some_and(|t| t.spec == template.spec && self.owns(t.owner_references())) {
            template.metadata.owner_references = Some(vec![self.owner.clone()]);
            self.templates
                .patch(&chosen.name, &params, &Patch::Apply(&template))
                .await
                .map_err(|e| write_failure("writing CatalogTemplate", &e))?;
        }
        if chosen.latest {
            let (readme, readme_truncated, default_values, default_values_omitted) = match content {
                Some(content) => (
                    content.readme,
                    content.readme_truncated.then_some(true),
                    content.default_values,
                    content.default_values_omitted.then_some(true),
                ),
                None => {
                    let spec = &same_detail.expect("a verified latest detail").spec;
                    (
                        spec.readme.clone(),
                        spec.readme_truncated,
                        spec.default_values.clone(),
                        spec.default_values_omitted,
                    )
                }
            };
            let spec = CatalogChartDetailSpec {
                source_name: self.source.to_string(),
                chart: chart.chart.clone(),
                version: chart.version.clone(),
                digest: chart.digest.clone(),
                readme,
                readme_truncated,
                default_values,
                default_values_omitted,
            };
            if !current_detail
                .is_some_and(|detail| detail.spec == spec && self.owns(detail.owner_references()))
            {
                let mut detail = CatalogChartDetail::new(&detail_name, spec);
                detail.metadata.owner_references = Some(vec![self.owner.clone()]);
                self.details
                    .patch(&detail_name, &params, &Patch::Apply(&detail))
                    .await
                    .map_err(|e| write_failure("writing CatalogChartDetail", &e))?;
            }
        }
        Ok(())
    }

    fn owns(&self, refs: &[OwnerReference]) -> bool {
        refs.iter().any(|owner| owner.uid == self.owner.uid)
    }
}

fn write_failure(action: &str, err: &kube::Error) -> Failure {
    // API errors may echo rejected repository metadata or document content.
    let detail = api_code(err).map_or("request failed".to_string(), |code| format!("HTTP {code}"));
    Failure::new("KubernetesError", format!("{action}: {detail}"))
}

fn chart_detail_name(source: &str, chart: &str) -> String {
    let mut hasher = Sha256::new();
    for part in [source, chart] {
        hasher.update((part.len() as u64).to_be_bytes());
        hasher.update(part.as_bytes());
    }
    let slug: String = chart
        .chars()
        .take(46)
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    let slug = slug.trim_matches('-');
    let slug = if slug.is_empty() { "chart" } else { slug };
    format!("{slug}-{}", &hex::encode(hasher.finalize())[..16])
}

/// Stable, readable object name. The hash covers the digest, so a template is an immutable pin.
fn template_name(source: &str, chart: &ChartVersion) -> String {
    let mut hasher = Sha256::new();
    for part in [source, &chart.chart, &chart.version, &chart.digest] {
        hasher.update((part.len() as u64).to_be_bytes());
        hasher.update(part.as_bytes());
    }
    let hash = hex::encode(hasher.finalize());
    let mut slug = String::new();
    for c in format!("{}-{}", chart.chart, chart.version)
        .chars()
        .take(60)
    {
        let c = c.to_ascii_lowercase();
        if c.is_ascii_alphanumeric() {
            slug.push(c);
        } else if !slug.is_empty() && !slug.ends_with('-') {
            slug.push('-');
        }
    }
    let slug = slug.trim_end_matches('-');
    if slug.is_empty() {
        format!("chart-{}", &hash[..16])
    } else {
        format!("{slug}-{}", &hash[..16])
    }
}

// ---------------------------------------------------------------------------------------------
// CatalogRelease reconciler (AC2, AC3)
// ---------------------------------------------------------------------------------------------

/// A client whose every request impersonates the namespace's deployer ServiceAccount (S4).
fn deployer_client(base: &Client, namespace: &str) -> Result<Client, Failure> {
    let user = HeaderValue::from_str(&format!(
        "system:serviceaccount:{namespace}:{DEPLOYER_SERVICE_ACCOUNT}"
    ))
    .map_err(|_| Failure::new("InternalError", "invalid namespace"))?;
    let base = base.clone();
    let service = tower::service_fn(move |mut request: Request<Body>| {
        let base = base.clone();
        request
            .headers_mut()
            .insert("impersonate-user", user.clone());
        async move { base.send(request).await }
    });
    Ok(Client::new(service, namespace))
}

async fn reconcile_release(ctx: &Ctx, namespace: &str, name: &str) -> Result<Action, Failure> {
    // Read live rather than from the watch cache: `status.deployedResources` must never be stale.
    let api = Api::<CatalogRelease>::namespaced(ctx.client.clone(), namespace);
    let Some(release) = api
        .get_opt(name)
        .await
        .map_err(|e| Failure::kube("reading CatalogRelease", &e))?
    else {
        return Ok(Action::await_change());
    };
    let mut release = ReleaseState { api, release };
    if release.release.metadata.deletion_timestamp.is_some() {
        return clean_up(ctx, namespace, &mut release).await;
    }

    let generation = release.release.metadata.generation;
    let mut status = release.status();
    if release.release.spec.paused {
        set_condition(
            &mut status.conditions,
            PAUSED,
            true,
            "Paused",
            "spec.paused is set; the deployed version is left unchanged",
            generation,
        );
        release.write_status(status).await?;
        return Ok(Action::await_change());
    }
    let deployed = status.phase == ReleasePhase::Ready
        && status
            .conditions
            .iter()
            .any(|c| c.type_ == READY && c.status == "True" && c.observed_generation == generation);
    if deployed {
        // Rendering again could rotate values generated by chart functions such as randAlphaNum.
        return Ok(Action::await_change());
    }

    match deploy(ctx, namespace, &mut release).await {
        Ok(()) => Ok(Action::await_change()),
        Err(failure) => {
            tracing::warn!(namespace, name, %failure, "CatalogRelease deployment failed");
            release.fail(&failure).await?;
            Ok(Action::requeue(RETRY))
        }
    }
}

/// The latest known release object; every write is guarded by its `resourceVersion`.
struct ReleaseState {
    api: Api<CatalogRelease>,
    release: CatalogRelease,
}

type ReleaseStatus = platform_api_types::catalog::CatalogReleaseStatus;

impl ReleaseState {
    fn status(&self) -> ReleaseStatus {
        self.release.status.clone().unwrap_or_default()
    }

    async fn write_status(&mut self, status: ReleaseStatus) -> Result<(), Failure> {
        if self.release.status.as_ref() == Some(&status) {
            return Ok(());
        }
        // Explicit nulls and empty lists: a merge patch would otherwise keep the old values.
        let patch = json!({
            "metadata": { "resourceVersion": self.release.metadata.resource_version },
            "status": {
                "phase": status.phase,
                "renderedDigest": status.rendered_digest,
                "deployedResources": status.deployed_resources,
                "conditions": status.conditions,
            }
        });
        self.release = self
            .api
            .patch_status(
                &self.release.name_any(),
                &PatchParams::default(),
                &Patch::Merge(patch),
            )
            .await
            .map_err(|e| Failure::kube("updating CatalogRelease status", &e))?;
        Ok(())
    }

    /// Records a failure while keeping the inventory needed for retries and cleanup.
    async fn fail(&mut self, failure: &Failure) -> Result<(), Failure> {
        let mut status = self.status();
        status.phase = ReleasePhase::Failed;
        set_condition(
            &mut status.conditions,
            READY,
            false,
            failure.reason,
            &failure.message,
            self.release.metadata.generation,
        );
        self.write_status(status).await
    }

    async fn set_finalizer(&mut self, present: bool) -> Result<(), Failure> {
        let mut finalizers = self.release.finalizers().to_vec();
        if finalizers.iter().any(|f| f == FINALIZER) == present {
            return Ok(());
        }
        finalizers.retain(|f| f != FINALIZER);
        if present {
            finalizers.push(FINALIZER.to_string());
        }
        let patch = json!({ "metadata": {
            "resourceVersion": self.release.metadata.resource_version,
            "finalizers": finalizers,
        }});
        match self
            .api
            .patch(
                &self.release.name_any(),
                &PatchParams::default(),
                &Patch::Merge(patch),
            )
            .await
        {
            Ok(release) => self.release = release,
            Err(e) if !present && api_code(&e) == Some(404) => {}
            Err(e) => return Err(Failure::kube("updating CatalogRelease finalizers", &e)),
        }
        Ok(())
    }
}

async fn deploy(ctx: &Ctx, namespace: &str, state: &mut ReleaseState) -> Result<(), Failure> {
    require_managed_namespace(ctx, namespace).await?;
    state.set_finalizer(true).await?;

    let rendered = render_release(ctx, namespace, &state.release).await?;
    let digest = hex::encode(Sha256::digest(rendered.as_bytes()));
    let objects = blocking(move || parse_manifests(&rendered)).await?;
    let uid = state
        .release
        .uid()
        .ok_or_else(|| Failure::new("InternalError", "CatalogRelease has no UID"))?;
    let client = deployer_client(&ctx.client, namespace)?;
    let targets = validate_targets(&client, namespace, &uid, objects).await?;

    // Record everything about to be touched first, so a crash or failed status write can never
    // leave objects this release does not know about.
    let desired: Vec<DeployedResourceRef> = targets.iter().map(|t| t.reference.clone()).collect();
    let mut status = state.status();
    let obsolete: Vec<DeployedResourceRef> = status
        .deployed_resources
        .iter()
        .filter(|old| !desired.iter().any(|new| same_object(old, new)))
        .cloned()
        .collect();
    let generation = state.release.metadata.generation;
    status.phase = ReleasePhase::Pending;
    status.deployed_resources = desired.iter().chain(&obsolete).cloned().collect();
    status.conditions.retain(|c| c.type_ != PAUSED);
    set_condition(
        &mut status.conditions,
        READY,
        false,
        "Deploying",
        &format!("applying {} objects", desired.len()),
        generation,
    );
    state.write_status(status).await?;

    for target in &targets {
        target
            .apply(&uid, false)
            .await
            .map_err(|e| target.failure(&e))?;
    }
    // Only after the whole new version is in place.
    delete_objects(&client, namespace, &uid, &obsolete).await?;

    let mut status = state.status();
    status.phase = ReleasePhase::Ready;
    status.rendered_digest = Some(digest);
    status.deployed_resources = desired;
    set_condition(
        &mut status.conditions,
        READY,
        true,
        "Deployed",
        &format!("{} objects applied", targets.len()),
        generation,
    );
    state.write_status(status).await
}

async fn require_managed_namespace(ctx: &Ctx, name: &str) -> Result<(), Failure> {
    let namespace = Api::<Namespace>::all(ctx.client.clone())
        .get(name)
        .await
        .map_err(|e| Failure::kube("reading Namespace", &e))?;
    let managed = namespace
        .labels()
        .get(TENANT_LABEL_KEY)
        .is_some_and(|tenant| !tenant.is_empty());
    if managed {
        Ok(())
    } else {
        Err(Failure::new(
            "NamespaceNotManaged",
            format!("namespace {name} is not managed by a Tenant (label {TENANT_LABEL_KEY})"),
        ))
    }
}

async fn render_release(
    ctx: &Ctx,
    namespace: &str,
    release: &CatalogRelease,
) -> Result<String, Failure> {
    let template_name = &release.spec.template_ref.name;
    let template = Api::<CatalogTemplate>::all(ctx.client.clone())
        .get_opt(template_name)
        .await
        .map_err(|e| Failure::kube("reading CatalogTemplate", &e))?
        .ok_or_else(|| {
            Failure::new(
                "TemplateNotFound",
                format!("CatalogTemplate {template_name} does not exist"),
            )
        })?
        .spec;
    let source = Api::<CatalogSource>::all(ctx.client.clone())
        .get_opt(&template.source_name)
        .await
        .map_err(|e| Failure::kube("reading CatalogSource", &e))?
        .ok_or_else(|| {
            Failure::new(
                "SourceNotFound",
                format!("CatalogSource {} does not exist", template.source_name),
            )
        })?;
    let repository = Repository::open(ctx, &source).await?;
    let chart = repository
        .index
        .charts
        .iter()
        .find(|c| {
            c.chart == template.chart
                && c.version == template.version
                && c.digest == template.digest
        })
        .ok_or_else(|| {
            Failure::new(
                "ChartNotFound",
                format!(
                    "{} {} with digest {} is no longer in repository {}",
                    template.chart, template.version, template.digest, template.source_name
                ),
            )
        })?;
    let archive = repository.archive(chart).await?;
    let kube_version = ctx
        .client
        .apiserver_version()
        .await
        .map_err(|e| Failure::kube("reading the Kubernetes version", &e))?
        .git_version;
    let values = release.spec.values.clone().unwrap_or_else(|| json!({}));
    helm_template(
        &ctx.helm,
        &release.name_any(),
        namespace,
        &kube_version,
        &archive,
        &values,
    )
    .await
}

/// Private (0700) scratch directory, removed on drop.
struct Workspace(PathBuf);

impl Workspace {
    fn new() -> std::io::Result<Self> {
        use std::os::unix::fs::DirBuilderExt;
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let path = std::env::temp_dir().join(format!(
            "akuma-helm-{}-{}-{nanos}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        // Fails if the path already exists, so a planted directory or symlink is never used.
        std::fs::DirBuilder::new().mode(0o700).create(&path)?;
        Ok(Self(path))
    }
}

impl Drop for Workspace {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Client-side `helm template`: no shell, no inherited environment, no cluster access.
async fn helm_template(
    helm: &Path,
    release: &str,
    namespace: &str,
    kube_version: &str,
    archive: &[u8],
    values: &Value,
) -> Result<String, Failure> {
    let failed = |detail: String| Failure::new("RenderFailed", detail);
    let workspace = Workspace::new().map_err(|e| failed(format!("creating workspace: {e}")))?;
    let directory = workspace.0.as_path();
    let write = |name: &'static str, content: Vec<u8>| async move {
        tokio::fs::write(directory.join(name), content)
            .await
            .map_err(|e| failed(format!("writing {name}: {e}")))
    };
    write("chart.tgz", archive.to_vec()).await?;
    write("values.json", values.to_string().into_bytes()).await?;
    let mut child = tokio::process::Command::new(helm)
        .args(["template", release, "./chart.tgz"])
        .args(["--namespace", namespace, "--kube-version", kube_version])
        .args(["--values", "values.json"])
        // CRDs are rendered so that they are rejected visibly rather than silently skipped;
        // hooks are omitted because template mode cannot run them at the right time.
        .args(["--include-crds", "--no-hooks"])
        .current_dir(directory)
        .env_clear()
        .env("HOME", directory)
        .env("TMPDIR", directory)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| failed(format!("starting helm: {e}")))?;
    let (stdout, stderr) = (child.stdout.take(), child.stderr.take());
    let run = async {
        let (stdout, stderr) = tokio::try_join!(
            read_bounded(stdout, MAX_RENDERED_BYTES, "helm output"),
            read_bounded(stderr, MAX_HELM_STDERR_BYTES, "helm error output"),
        )?;
        let status = child.wait().await.map_err(|e| e.to_string())?;
        Ok::<_, String>((status, stdout, stderr))
    };
    let (status, stdout, stderr) = tokio::time::timeout(HELM_TIMEOUT, run)
        .await
        .map_err(|_| failed(format!("helm timed out after {}s", HELM_TIMEOUT.as_secs())))?
        .map_err(failed)?;
    if !status.success() {
        let detail = String::from_utf8_lossy(&stderr);
        let detail = detail.replace(&*directory.to_string_lossy(), "");
        return Err(failed(format!("helm template: {}", detail.trim())));
    }
    String::from_utf8(stdout).map_err(|_| failed("helm output is not UTF-8".into()))
}

async fn read_bounded(
    reader: Option<impl AsyncRead + Unpin>,
    limit: usize,
    what: &str,
) -> Result<Vec<u8>, String> {
    let mut output = Vec::new();
    if let Some(reader) = reader {
        reader
            .take(limit as u64 + 1)
            .read_to_end(&mut output)
            .await
            .map_err(|e| e.to_string())?;
    }
    if output.len() > limit {
        return Err(format!("{what} exceeds {limit} bytes"));
    }
    Ok(output)
}

/// Parses rendered manifests, flattening `v1/List`, with the YAML 1.1 scalars Kubernetes accepts.
fn parse_manifests(rendered: &str) -> Result<Vec<Value>, Failure> {
    let options = serde_saphyr::options! {
        legacy_octal_numbers: true,
        strict_booleans: false,
    };
    let documents: Vec<Value> = serde_saphyr::from_multiple_with_options(rendered, options)
        .map_err(|e| Failure::new("InvalidManifest", format!("rendered YAML: {e}")))?;
    let mut objects = Vec::new();
    for document in documents {
        if document.is_null() {
            continue;
        }
        if document["apiVersion"] == "v1" && document["kind"] == "List" {
            objects.extend(document["items"].as_array().cloned().unwrap_or_default());
        } else {
            objects.push(document);
        }
    }
    if objects.is_empty() {
        return Err(Failure::new(
            "InvalidManifest",
            "chart rendered no Kubernetes objects with these values",
        ));
    }
    Ok(objects)
}

struct Target {
    api: Api<DynamicObject>,
    body: Value,
    reference: DeployedResourceRef,
    /// UID of the object already owned by this release, if any.
    live_uid: Option<String>,
}

impl Target {
    /// Server-Side Apply. Existing objects are pinned by UID and force-applied; for new ones a
    /// concurrent creation by anyone else surfaces as a field conflict instead of being taken over.
    async fn apply(&self, release_uid: &str, dry_run: bool) -> Result<(), kube::Error> {
        let mut body = self.body.clone();
        if let Some(uid) = &self.live_uid {
            body["metadata"]["uid"] = json!(uid);
        }
        let mut params = PatchParams::apply(&format!("akuma-catalog-{release_uid}"));
        params.force = self.live_uid.is_some();
        params.dry_run = dry_run;
        self.api
            .patch(&self.reference.name, &params, &Patch::Apply(&body))
            .await
            .map(|_| ())
    }

    fn describe(&self) -> String {
        let r = &self.reference;
        if r.namespace.is_empty() {
            format!("{} {}", r.kind, r.name)
        } else {
            format!("{} {}/{}", r.kind, r.namespace, r.name)
        }
    }

    fn failure(&self, error: &kube::Error) -> Failure {
        let reason = match api_code(error) {
            Some(403) => "Forbidden",
            Some(409) => "Conflict",
            Some(code) if (400..500).contains(&code) => "InvalidObject",
            _ => "KubernetesError",
        };
        Failure::new(
            reason,
            format!("{}: {}", self.describe(), kube_message(error)),
        )
    }
}

fn group_of(api_version: &str) -> &str {
    api_version.split_once('/').map_or("", |(group, _)| group)
}

/// Same object regardless of API version, so a chart moving to a newer version never prunes itself.
fn same_object(a: &DeployedResourceRef, b: &DeployedResourceRef) -> bool {
    group_of(&a.api_version) == group_of(&b.api_version)
        && (&a.kind, &a.namespace, &a.name) == (&b.kind, &b.namespace, &b.name)
}

/// Dry-runs every object as the deployer before anything is written. Kubernetes RBAC is the
/// authority for cluster-scoped and cross-namespace objects (S4); they are additionally refused
/// here so that extra permissions granted to the deployer cannot widen the catalog's boundary.
async fn validate_targets(
    client: &Client,
    namespace: &str,
    release_uid: &str,
    objects: Vec<Value>,
) -> Result<Vec<Target>, Failure> {
    let mut kinds: HashMap<(String, String), Option<(ApiResource, Scope)>> = HashMap::new();
    let mut targets: Vec<Target> = Vec::new();
    let mut rejected: Vec<Failure> = Vec::new();
    for mut body in objects {
        let field = |pointer: &str| {
            body.pointer(pointer)
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string()
        };
        let (api_version, kind) = (field("/apiVersion"), field("/kind"));
        let (name, declared) = (field("/metadata/name"), field("/metadata/namespace"));
        if api_version.is_empty() || kind.is_empty() || name.is_empty() {
            rejected.push(Failure::new(
                "InvalidManifest",
                format!(
                    "object `{api_version} {kind} {name}` needs apiVersion, kind and metadata.name"
                ),
            ));
            continue;
        }
        let key = (api_version.clone(), kind.clone());
        let resolved = match kinds.get(&key) {
            Some(resolved) => resolved.clone(),
            None => {
                let resolved = resolve_kind(client, &api_version, &kind).await?;
                kinds.insert(key, resolved.clone());
                resolved
            }
        };
        let Some((resource, scope)) = resolved else {
            rejected.push(Failure::new(
                "UnknownKind",
                format!("{kind} {name}: the cluster does not serve {api_version} {kind}"),
            ));
            continue;
        };

        let target_namespace = match scope {
            Scope::Cluster => String::new(),
            Scope::Namespaced if declared.is_empty() => namespace.to_string(),
            Scope::Namespaced => declared,
        };
        let Some(metadata) = body["metadata"].as_object_mut() else {
            continue; // Unreachable: `metadata.name` was read above.
        };
        for server_owned in [
            "uid",
            "resourceVersion",
            "managedFields",
            "creationTimestamp",
        ] {
            metadata.remove(server_owned);
        }
        if target_namespace.is_empty() {
            metadata.remove("namespace");
        } else {
            metadata.insert("namespace".into(), json!(target_namespace));
        }
        let labels = metadata.entry("labels").or_insert_with(|| json!({}));
        if labels.is_null() {
            *labels = json!({});
        }
        if let Some(labels) = labels.as_object_mut() {
            labels.insert(RELEASE_UID_LABEL.into(), json!(release_uid));
        }

        let inside = scope == Scope::Namespaced && target_namespace == namespace;
        let mut target = Target {
            api: if scope == Scope::Cluster {
                Api::all_with(client.clone(), &resource)
            } else {
                Api::namespaced_with(client.clone(), &target_namespace, &resource)
            },
            reference: DeployedResourceRef {
                api_version,
                kind,
                namespace: target_namespace,
                name,
            },
            body,
            live_uid: None,
        };
        if targets
            .iter()
            .any(|t| same_object(&t.reference, &target.reference))
        {
            rejected.push(Failure::new(
                "InvalidManifest",
                format!("{} is rendered more than once", target.describe()),
            ));
            continue;
        }
        if inside {
            match target.api.get_opt(&target.reference.name).await {
                Ok(None) => {}
                Ok(Some(live)) if owned_by(&live, release_uid) => target.live_uid = live.uid(),
                Ok(Some(_)) => {
                    rejected.push(Failure::new(
                        "Conflict",
                        format!(
                            "{} already exists and is not managed by this release",
                            target.describe()
                        ),
                    ));
                    continue;
                }
                Err(e) => {
                    rejected.push(target.failure(&e));
                    continue;
                }
            }
        }
        let dry_run = target.apply(release_uid, true).await;
        match (inside, dry_run) {
            (true, Ok(())) => targets.push(target),
            (true, Err(e)) => rejected.push(target.failure(&e)),
            (false, result) => {
                let detail = result.err().map(|e| kube_message(&e)).unwrap_or_else(|| {
                    "releases may only contain objects in their own namespace".into()
                });
                rejected.push(Failure::new(
                    "Forbidden",
                    format!(
                        "{} is outside namespace {namespace}: {detail}",
                        target.describe()
                    ),
                ));
            }
        }
    }
    if rejected.is_empty() {
        return Ok(targets);
    }
    // Lead with the security-relevant reason when several objects fail for different ones.
    let reason = rejected
        .iter()
        .find(|f| f.reason == "Forbidden")
        .map_or(rejected[0].reason, |f| f.reason);
    let messages: Vec<String> = rejected.into_iter().map(|f| f.message).collect();
    Err(Failure::new(reason, messages.join("; ")))
}

fn owned_by(object: &DynamicObject, release_uid: &str) -> bool {
    object
        .labels()
        .get(RELEASE_UID_LABEL)
        .is_some_and(|uid| uid == release_uid)
}

/// Resolves a kind through discovery; `None` means the cluster definitely does not serve it.
async fn resolve_kind(
    client: &Client,
    api_version: &str,
    kind: &str,
) -> Result<Option<(ApiResource, Scope)>, Failure> {
    let (group, version) = api_version.split_once('/').unwrap_or(("", api_version));
    let gvk = GroupVersionKind::gvk(group, version, kind);
    match discovery::pinned_kind(client, &gvk).await {
        Ok((resource, capabilities)) => Ok(Some((resource, capabilities.scope))),
        Err(e) if not_served(&e) => Ok(None),
        Err(e) => Err(Failure::kube(
            &format!("discovering {api_version} {kind}"),
            &e,
        )),
    }
}

fn not_served(error: &kube::Error) -> bool {
    api_code(error) == Some(404)
        || matches!(
            error,
            kube::Error::Discovery(
                DiscoveryError::MissingKind(_)
                    | DiscoveryError::MissingApiGroup(_)
                    | DiscoveryError::MissingResource(_)
                    | DiscoveryError::EmptyApiGroup(_)
            )
        )
}

/// Like [`resolve_kind`], but follows a kind whose recorded API version was since removed.
async fn resolve_deployed_kind(
    client: &Client,
    reference: &DeployedResourceRef,
) -> Result<Option<ApiResource>, Failure> {
    if let Some((resource, _)) =
        resolve_kind(client, &reference.api_version, &reference.kind).await?
    {
        return Ok(Some(resource));
    }
    let group = group_of(&reference.api_version);
    if group.is_empty() {
        return Ok(None);
    }
    match discovery::group(client, group).await {
        Ok(group) => Ok(group
            .recommended_kind(&reference.kind)
            .map(|(resource, _)| resource)),
        Err(e) if not_served(&e) => Ok(None),
        Err(e) => Err(Failure::kube(&format!("discovering API group {group}"), &e)),
    }
}

/// Deletes this release's objects (in reverse apply order) and returns how many still exist.
/// Objects that are gone, or that now belong to someone else, count as cleaned up.
async fn delete_objects(
    client: &Client,
    namespace: &str,
    release_uid: &str,
    references: &[DeployedResourceRef],
) -> Result<usize, Failure> {
    let mut remaining = 0;
    let mut failures = Vec::new();
    for reference in references.iter().rev() {
        if reference.namespace != namespace {
            continue; // Never recorded by this controller.
        }
        let Some(resource) = resolve_deployed_kind(client, reference).await? else {
            continue;
        };
        let api: Api<DynamicObject> = Api::namespaced_with(client.clone(), namespace, &resource);
        let describe = |e: &kube::Error| {
            format!(
                "{} {namespace}/{}: {}",
                reference.kind,
                reference.name,
                kube_message(e)
            )
        };
        let live = match api.get_opt(&reference.name).await {
            Ok(Some(live)) if owned_by(&live, release_uid) => live,
            Ok(_) => continue,
            Err(e) => {
                failures.push(describe(&e));
                continue;
            }
        };
        remaining += 1;
        if live.metadata.deletion_timestamp.is_some() {
            continue;
        }
        let params = DeleteParams {
            propagation_policy: Some(PropagationPolicy::Background),
            preconditions: Some(Preconditions {
                uid: live.uid(),
                resource_version: None,
            }),
            ..DeleteParams::default()
        };
        match api.delete(&reference.name, &params).await {
            Ok(_) => {}
            Err(e) if api_code(&e) == Some(404) => remaining -= 1,
            Err(e) => failures.push(describe(&e)),
        }
    }
    if failures.is_empty() {
        Ok(remaining)
    } else {
        Err(Failure::new("CleanupFailed", failures.join("; ")))
    }
}

async fn clean_up(ctx: &Ctx, namespace: &str, state: &mut ReleaseState) -> Result<Action, Failure> {
    if !state.release.finalizers().iter().any(|f| f == FINALIZER) {
        return Ok(Action::await_change());
    }
    let live = Api::<Namespace>::all(ctx.client.clone())
        .get_opt(namespace)
        .await
        .map_err(|e| Failure::kube("reading Namespace", &e))?;
    // A terminating namespace deletes the deployer's RoleBinding and every object by itself;
    // waiting for our own cleanup would only block it.
    let terminating = live.is_none_or(|n| n.metadata.deletion_timestamp.is_some());
    if !terminating {
        let uid = state.release.uid().unwrap_or_default();
        let inventory = state.status().deployed_resources;
        let client = deployer_client(&ctx.client, namespace)?;
        match delete_objects(&client, namespace, &uid, &inventory).await {
            Ok(0) => {}
            Ok(_) => return Ok(Action::requeue(CLEANUP_POLL)),
            Err(failure) => {
                state.fail(&failure).await?;
                return Ok(Action::requeue(RETRY));
            }
        }
    }
    state.set_finalizer(false).await?;
    Ok(Action::await_change())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    use axum::response::IntoResponse;
    use http::{Method, Response, StatusCode};

    // --- Fake Kubernetes API: discovery, RBAC of the `edit`-bound deployer, SSA, status, delete ---

    #[derive(Clone, Debug)]
    struct Call {
        method: Method,
        path: String,
        query: String,
        user: Option<String>,
        body: Value,
    }

    type CallMatcher = fn(&Call) -> bool;

    #[derive(Default)]
    struct Cluster {
        objects: Mutex<BTreeMap<String, Value>>,
        calls: Mutex<Vec<Call>>,
        /// Fails the first call this matches, once.
        fail_once: Mutex<Option<CallMatcher>>,
        /// Simulates a deployer that was mistakenly granted cluster-wide permissions.
        deployer_is_admin: std::sync::atomic::AtomicBool,
        revision: AtomicU64,
    }

    const CATALOG: &str = "/apis/catalog.akuma.io/v1alpha1";
    const COLLECTIONS: [&str; 9] = [
        "namespaces",
        "secrets",
        "configmaps",
        "clusterroles",
        "customresourcedefinitions",
        "catalogsources",
        "catalogtemplates",
        "catalogchartdetails",
        "catalogreleases",
    ];

    fn merge(target: &mut Value, patch: &Value) {
        match (target.as_object_mut(), patch.as_object()) {
            (Some(target), Some(patch)) => {
                for (key, value) in patch {
                    if value.is_null() {
                        target.remove(key);
                    } else {
                        merge(target.entry(key).or_insert(Value::Null), value);
                    }
                }
            }
            (None, Some(_)) => {
                *target = json!({});
                merge(target, patch);
            }
            _ => *target = patch.clone(),
        }
    }

    impl Cluster {
        fn client(self: &Arc<Self>) -> Client {
            let cluster = self.clone();
            Client::new(
                tower::service_fn(move |request: Request<Body>| {
                    let cluster = cluster.clone();
                    async move {
                        let (parts, body) = request.into_parts();
                        let bytes = body.collect().await.unwrap().to_bytes();
                        let call = Call {
                            method: parts.method,
                            path: parts.uri.path().to_string(),
                            query: parts.uri.query().unwrap_or_default().to_string(),
                            user: parts
                                .headers
                                .get("impersonate-user")
                                .map(|v| v.to_str().unwrap().to_string()),
                            body: serde_json::from_slice(&bytes).unwrap_or(Value::Null),
                        };
                        cluster.calls.lock().unwrap().push(call.clone());
                        let (code, body) = match cluster.handle(&call) {
                            Ok(body) => (200, body),
                            Err((code, message)) => (
                                code,
                                json!({"kind": "Status", "apiVersion": "v1", "status": "Failure",
                                       "code": code, "message": message, "reason": "Test"}),
                            ),
                        };
                        Ok::<_, std::convert::Infallible>(
                            Response::builder()
                                .status(code)
                                .header("content-type", "application/json")
                                .body(Body::from(body.to_string().into_bytes()))
                                .unwrap(),
                        )
                    }
                }),
                "default",
            )
        }

        fn handle(&self, call: &Call) -> Result<Value, (u16, String)> {
            let mut fail_once = self.fail_once.lock().unwrap();
            if fail_once.is_some_and(|matches| matches(call)) {
                *fail_once = None;
                return Err((500, "injected failure".into()));
            }
            drop(fail_once);
            let resource = |name: &str, kind: &str, namespaced: bool| {
                json!({"name": name, "singularName": "", "kind": kind, "namespaced": namespaced,
                       "verbs": ["get", "patch", "delete"]})
            };
            let list = |group_version: &str, resources: Value| {
                Ok(json!({"kind": "APIResourceList", "apiVersion": "v1",
                          "groupVersion": group_version, "resources": resources}))
            };
            match call.path.as_str() {
                "/version" => {
                    return Ok(json!({"major": "1", "minor": "37", "gitVersion": "v1.37.2",
                        "gitCommit": "", "gitTreeState": "", "buildDate": "", "goVersion": "",
                        "compiler": "", "platform": ""}))
                }
                "/api/v1" => {
                    return list(
                        "v1",
                        json!([
                            resource("configmaps", "ConfigMap", true),
                            resource("secrets", "Secret", true)
                        ]),
                    )
                }
                "/apis/rbac.authorization.k8s.io/v1" => {
                    return list(
                        "rbac.authorization.k8s.io/v1",
                        json!([resource("clusterroles", "ClusterRole", false)]),
                    )
                }
                "/apis/apiextensions.k8s.io/v1" => {
                    return list(
                        "apiextensions.k8s.io/v1",
                        json!([resource(
                            "customresourcedefinitions",
                            "CustomResourceDefinition",
                            false
                        )]),
                    )
                }
                _ => {}
            }
            if let Some(user) = &call.user {
                let namespace = user.split(':').nth(2).unwrap();
                let own = format!("/api/v1/namespaces/{namespace}/");
                if !call.path.starts_with(&own) && !self.deployer_is_admin.load(Ordering::Relaxed) {
                    return Err((403, format!("User \"{user}\" cannot access {}", call.path)));
                }
            }
            let status_write = call.path.ends_with("/status");
            let path = call.path.trim_end_matches("/status").to_string();
            let mut objects = self.objects.lock().unwrap();
            let last = path.rsplit('/').next().unwrap();
            if call.method == Method::GET && COLLECTIONS.contains(&last) {
                let suffix = format!("/{last}/");
                let items: Vec<&Value> = objects
                    .iter()
                    .filter(|(key, _)| key.starts_with(CATALOG) && key.contains(&suffix))
                    .map(|(_, object)| object)
                    .collect();
                return Ok(
                    json!({"kind": "List", "apiVersion": "v1", "metadata": {}, "items": items}),
                );
            }
            let current = objects.get(&path).cloned();
            let not_found = || (404, format!("{path} not found"));
            let revision = json!(self.revision.fetch_add(1, Ordering::Relaxed).to_string());
            match call.method {
                Method::GET => current.ok_or_else(not_found),
                Method::DELETE => {
                    let current = current.ok_or_else(not_found)?;
                    let wanted = &call.body["preconditions"]["uid"];
                    if !wanted.is_null() && *wanted != current["metadata"]["uid"] {
                        return Err((409, "uid precondition failed".into()));
                    }
                    objects.remove(&path);
                    Ok(
                        json!({"kind": "Status", "apiVersion": "v1", "status": "Success", "code": 200}),
                    )
                }
                Method::PATCH if call.query.contains("fieldManager") => {
                    let mut next = call.body.clone();
                    let live = current.as_ref().map(|c| c["metadata"]["uid"].clone());
                    let wanted = next["metadata"]["uid"].clone();
                    if !wanted.is_null() && Some(&wanted) != live.as_ref() {
                        return Err((409, "uid mismatch".into()));
                    }
                    if current.is_some() && !call.query.contains("force=true") {
                        return Err((409, "conflict with another field manager".into()));
                    }
                    if call.query.contains("dryRun=All") {
                        return Ok(next);
                    }
                    next["metadata"]["uid"] = live.unwrap_or_else(|| json!(format!("uid-{path}")));
                    next["metadata"]["resourceVersion"] = revision;
                    objects.insert(path, next.clone());
                    Ok(next)
                }
                Method::PATCH => {
                    let mut next = current.ok_or_else(not_found)?;
                    let expected = &call.body["metadata"]["resourceVersion"];
                    if !expected.is_null() && *expected != next["metadata"]["resourceVersion"] {
                        return Err((409, "stale resourceVersion".into()));
                    }
                    if status_write {
                        merge(&mut next, &json!({"status": call.body["status"]}));
                    } else {
                        merge(&mut next, &call.body);
                    }
                    next["metadata"]["resourceVersion"] = revision;
                    let released = next["metadata"]["finalizers"] == json!([])
                        && !next["metadata"]["deletionTimestamp"].is_null();
                    if released {
                        objects.remove(&path);
                    } else {
                        objects.insert(path, next.clone());
                    }
                    Ok(next)
                }
                _ => Err((405, "unsupported".into())),
            }
        }

        fn put(&self, path: &str, object: Value) {
            self.objects
                .lock()
                .unwrap()
                .insert(path.to_string(), object);
        }

        fn get(&self, path: &str) -> Option<Value> {
            self.objects.lock().unwrap().get(path).cloned()
        }

        fn edit(&self, path: &str, change: Value) {
            merge(self.objects.lock().unwrap().get_mut(path).unwrap(), &change);
        }

        fn names(&self, fragment: &str) -> Vec<String> {
            let objects = self.objects.lock().unwrap();
            objects
                .keys()
                .filter(|k| k.contains(fragment))
                .cloned()
                .collect()
        }

        fn take_calls(&self) -> Vec<Call> {
            std::mem::take(&mut *self.calls.lock().unwrap())
        }

        fn templates(&self) -> Vec<CatalogTemplate> {
            self.names("/catalogtemplates/")
                .iter()
                .map(|name| serde_json::from_value(self.get(name).unwrap()).unwrap())
                .collect()
        }

        fn template(&self, chart: &str, version: &str) -> String {
            self.templates()
                .iter()
                .find(|t| t.spec.chart == chart && t.spec.version == version)
                .unwrap_or_else(|| panic!("no template for {chart} {version}"))
                .name_any()
        }

        fn namespace(&self, name: &str) {
            self.put(
                &format!("/api/v1/namespaces/{name}"),
                json!({"apiVersion": "v1", "kind": "Namespace",
                       "metadata": {"name": name, "labels": {TENANT_LABEL_KEY: "acme"}}}),
            );
        }

        fn release(&self, namespace: &str, template: &str, values: Value) -> String {
            let path = format!("{CATALOG}/namespaces/{namespace}/catalogreleases/web");
            self.put(
                &path,
                json!({"apiVersion": "catalog.akuma.io/v1alpha1", "kind": "CatalogRelease",
                    "metadata": {"name": "web", "namespace": namespace, "generation": 1,
                                 "uid": format!("release-{namespace}"), "resourceVersion": "r0"},
                    "spec": {"templateRef": {"name": template}, "values": values, "paused": false}}),
            );
            path
        }

        fn status(&self, path: &str) -> ReleaseStatus {
            serde_json::from_value(self.get(path).unwrap()["status"].clone()).unwrap()
        }
    }

    fn ready(conditions: &[Condition]) -> &Condition {
        conditions.iter().find(|c| c.type_ == READY).unwrap()
    }

    // --- Fixture Helm repository: real `helm package` archives served over loopback HTTP ---

    #[derive(Clone)]
    enum Reply {
        Bytes(Vec<u8>),
        Redirect(String),
        Delayed(Vec<u8>, Arc<tokio::sync::Notify>, Arc<tokio::sync::Notify>),
    }

    /// Path and `Authorization` header.
    type SiteRequest = (String, Option<String>);

    #[derive(Default)]
    struct Site {
        files: Mutex<HashMap<String, Reply>>,
        requests: Mutex<Vec<SiteRequest>>,
    }

    impl Site {
        async fn start() -> (Arc<Self>, String) {
            let site = Arc::new(Self::default());
            let state = site.clone();
            let app = axum::Router::new().fallback(move |request: axum::extract::Request| {
                let site = state.clone();
                async move {
                    let path = request.uri().path().to_string();
                    let auth = request
                        .headers()
                        .get("authorization")
                        .map(|v| v.to_str().unwrap().to_string());
                    site.requests.lock().unwrap().push((path.clone(), auth));
                    let reply = site.files.lock().unwrap().get(&path).cloned();
                    match reply {
                        Some(Reply::Bytes(bytes)) => bytes.into_response(),
                        Some(Reply::Delayed(bytes, started, resume)) => {
                            started.notify_one();
                            resume.notified().await;
                            bytes.into_response()
                        }
                        Some(Reply::Redirect(to)) => {
                            (StatusCode::FOUND, [("location", to)]).into_response()
                        }
                        None => StatusCode::NOT_FOUND.into_response(),
                    }
                }
            });
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let url = format!("http://{}", listener.local_addr().unwrap());
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            (site, url)
        }

        fn serve(&self, path: &str, bytes: impl Into<Vec<u8>>) {
            let reply = Reply::Bytes(bytes.into());
            self.files.lock().unwrap().insert(path.into(), reply);
        }

        fn requests(&self) -> Vec<SiteRequest> {
            std::mem::take(&mut *self.requests.lock().unwrap())
        }

        /// Publishes charts and an index with relative URLs under `/repo`.
        fn publish(&self, charts: &[Chart]) {
            let mut index = String::from("apiVersion: v1\nentries:\n");
            for chart in charts {
                let file = format!("{}-{}.tgz", chart.name, chart.version);
                self.serve(&format!("/repo/charts/{file}"), chart.archive.clone());
                index += &format!(
                    "  {0}-{1}:\n  - name: {0}\n    version: {1}\n    description: Fixture\n    \
                     digest: {2}\n    urls: [charts/{file}]\n",
                    chart.name,
                    chart.version,
                    hex::encode(Sha256::digest(&chart.archive))
                );
            }
            self.serve("/repo/index.yaml", index);
        }
    }

    fn helm() -> PathBuf {
        std::env::var_os("AKUMA_HELM_BIN")
            .map(PathBuf::from)
            .or_else(|| {
                std::env::split_paths(&std::env::var_os("PATH")?)
                    .map(|dir| dir.join("helm"))
                    .find(|path| path.is_file())
            })
            .expect("these tests need the Helm version pinned in docker/Dockerfile.controller")
    }

    #[derive(Clone)]
    struct Chart {
        name: &'static str,
        version: &'static str,
        archive: Vec<u8>,
    }

    fn chart(name: &'static str, version: &'static str, files: &[(&str, &str)]) -> Chart {
        let files: Vec<_> = files
            .iter()
            .map(|(path, content)| (*path, content.as_bytes()))
            .collect();
        chart_bytes(name, version, &files)
    }

    fn chart_bytes(name: &'static str, version: &'static str, files: &[(&str, &[u8])]) -> Chart {
        let workspace = Workspace::new().unwrap();
        let root = workspace.0.join(name);
        std::fs::create_dir_all(root.join("templates")).unwrap();
        std::fs::create_dir_all(root.join("crds")).unwrap();
        let metadata = format!("apiVersion: v2\nname: {name}\nversion: {version}\n");
        std::fs::write(root.join("Chart.yaml"), metadata).unwrap();
        for (path, content) in files {
            let path = root.join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, content).unwrap();
        }
        let output = std::process::Command::new(helm())
            .args(["package", name])
            .current_dir(&workspace.0)
            .env_clear()
            .env("HOME", &workspace.0)
            .output()
            .unwrap();
        assert!(output.status.success(), "{output:?}");
        let archive = std::fs::read(workspace.0.join(format!("{name}-{version}.tgz"))).unwrap();
        Chart {
            name,
            version,
            archive,
        }
    }

    const SCHEMA: &str = r#"{"type": "object", "required": ["color"],
        "properties": {"color": {"type": "string", "enum": ["red", "blue"]}}}"#;
    const MAIN: &str = "apiVersion: v1
kind: ConfigMap
metadata:
  name: {{ .Release.Name }}-main
data:
  color: {{ .Values.color }}
  namespace: {{ .Release.Namespace }}
  kube: {{ .Capabilities.KubeVersion.Version }}
";
    const EXTRA: &str = "apiVersion: v1
kind: ConfigMap
metadata:
  name: {{ .Release.Name }}-extra
  labels:
";
    const HOOK: &str = "apiVersion: v1
kind: ConfigMap
metadata:
  name: hook
  annotations: {helm.sh/hook: pre-delete}
";

    fn web_charts() -> Vec<Chart> {
        let v1 = [
            ("templates/a.yaml", MAIN),
            ("templates/b.yaml", EXTRA),
            ("templates/hook.yaml", HOOK),
            ("values.schema.json", SCHEMA),
        ];
        let v2 = [("templates/a.yaml", MAIN)];
        vec![chart("web", "1.0.0", &v1), chart("web", "2.0.0", &v2)]
    }

    struct Fixture {
        cluster: Arc<Cluster>,
        site: Arc<Site>,
        ctx: Ctx,
    }

    const SOURCE: &str = "/apis/catalog.akuma.io/v1alpha1/catalogsources/demo";

    impl Fixture {
        async fn new(charts: &[Chart]) -> Self {
            let cluster = Arc::new(Cluster::default());
            let (site, url) = Site::start().await;
            site.publish(charts);
            cluster.put(
                SOURCE,
                json!({"apiVersion": "catalog.akuma.io/v1alpha1", "kind": "CatalogSource",
                    "metadata": {"name": "demo", "uid": "source-uid", "generation": 1},
                    "spec": {"displayName": "Demo", "url": format!("{url}/repo/"),
                             "sourceType": "helm-repo", "syncIntervalSeconds": 45}}),
            );
            let ctx = Ctx {
                client: cluster.client(),
                http: Fetcher::new().unwrap(),
                helm: helm(),
            };
            Self { cluster, site, ctx }
        }

        async fn sync(&self) -> Condition {
            let action = reconcile_source(&self.ctx, "demo").await.unwrap();
            assert_eq!(action, Action::requeue(Duration::from_secs(45)));
            let status = &self.cluster.get(SOURCE).unwrap()["status"];
            let conditions: Vec<Condition> =
                serde_json::from_value(status["conditions"].clone()).unwrap();
            ready(&conditions).clone()
        }

        async fn reconcile(&self, namespace: &str) -> Action {
            reconcile_release(&self.ctx, namespace, "web")
                .await
                .unwrap()
        }
    }

    // --- AC1: CatalogSource ---

    #[tokio::test]
    async fn catalog_source_publishes_pinned_templates_and_is_idempotent() {
        let charts = web_charts();
        let f = Fixture::new(&charts).await;
        let condition = f.sync().await;
        assert_eq!(
            (condition.status.as_str(), condition.reason.as_str()),
            ("True", "Synced")
        );

        let templates = f.cluster.templates();
        assert_eq!(templates.len(), 2);
        for (template, chart) in templates.iter().zip(&charts) {
            assert_eq!(template.spec.chart, "web");
            assert_eq!(template.spec.version, chart.version);
            assert_eq!(
                template.spec.digest,
                hex::encode(Sha256::digest(&chart.archive))
            );
            assert_eq!(template.owner_references()[0].uid, "source-uid");
        }
        let schema: Value = serde_json::from_str(SCHEMA).unwrap();
        assert_eq!(templates[0].spec.values_schema, Some(schema));
        assert_eq!(templates[1].spec.values_schema, None);
        let status = f.cluster.get(SOURCE).unwrap()["status"].clone();
        assert_eq!(status["templateCount"], 2);
        assert!(status["lastSyncTime"].is_string());

        // A second sync of the same index neither re-downloads nor rewrites templates.
        f.site.requests();
        f.cluster.take_calls();
        f.sync().await;
        assert_eq!(f.site.requests().len(), 1, "only index.yaml");
        let calls = f.cluster.take_calls();
        assert!(!calls.iter().any(|c| {
            c.method != Method::GET
                && (c.path.contains("/catalogtemplates/")
                    || c.path.contains("/catalogchartdetails/"))
        }));
        let status_writes: Vec<_> = calls
            .iter()
            .filter(|call| call.path == format!("{SOURCE}/status"))
            .collect();
        assert_eq!(status_writes.len(), 2);
        let initial = &status_writes[0].body["status"];
        assert_eq!(initial["lastSyncTime"], status["lastSyncTime"]);
        assert_eq!(initial["templateCount"], 2);
        assert_condition(initial, SYNCING, "True", "Synchronizing");
        assert_condition(initial, READY, "True", "Synced");
        assert_condition(
            &status_writes[1].body["status"],
            SYNCING,
            "False",
            "SyncFinished",
        );
    }

    #[tokio::test]
    async fn catalog_source_failures_are_visible_and_keep_existing_templates() {
        let charts = web_charts();
        let f = Fixture::new(&charts).await;
        f.sync().await;
        let before = f.cluster.names("/catalogtemplates/");

        // 1.0.0 disappears while the new 3.0.0 is corrupt: nothing may be removed.
        let bad = chart("web", "3.0.0", &[("templates/a.yaml", MAIN)]);
        f.site.publish(&[charts[1].clone(), bad.clone()]);
        f.site
            .serve("/repo/charts/web-3.0.0.tgz", b"tampered".to_vec());
        let condition = f.sync().await;
        assert_eq!(condition.status, "False");
        assert!(condition
            .message
            .unwrap()
            .contains("does not match index digest"));
        assert_eq!(f.cluster.names("/catalogtemplates/"), before);

        f.site.files.lock().unwrap().remove("/repo/index.yaml");
        let condition = f.sync().await;
        assert_eq!(condition.reason, "DownloadFailed");
        assert!(condition.message.unwrap().contains("404"));
        assert_eq!(f.cluster.names("/catalogtemplates/"), before);

        // A complete sync prunes, except for templates a release still references.
        let old = f.cluster.template("web", "1.0.0");
        let release = f.cluster.release("team-a", &old, json!({}));
        f.site.publish(&[charts[1].clone(), bad]);
        assert_eq!(f.sync().await.status, "True");
        assert_eq!(f.cluster.templates().len(), 3);
        f.cluster.objects.lock().unwrap().remove(&release);
        f.sync().await;
        assert_eq!(f.cluster.templates().len(), 2);
    }

    #[tokio::test]
    async fn catalog_source_credentials_stay_on_the_source_origin() {
        let f = Fixture::new(&web_charts()[1..]).await;
        let (mirror, mirror_url) = Site::start().await;
        let archive = "/repo/charts/web-2.0.0.tgz";
        let moved = f.site.files.lock().unwrap().get(archive).cloned().unwrap();
        mirror
            .files
            .lock()
            .unwrap()
            .insert("/cdn.tgz".into(), moved);
        let redirect = Reply::Redirect(format!("{mirror_url}/cdn.tgz"));
        f.site
            .files
            .lock()
            .unwrap()
            .insert(archive.into(), redirect);
        f.cluster.edit(
            SOURCE,
            json!({"spec": {"authSecretRef": {"namespace": "akuma-credentials", "name": "repo"}}}),
        );
        // Missing Secret is diagnosable.
        assert_eq!(f.sync().await.reason, "CredentialsUnavailable");

        let encode = |v: &str| base64::engine::general_purpose::STANDARD.encode(v);
        f.cluster.put(
            "/api/v1/namespaces/akuma-credentials/secrets/repo",
            json!({"apiVersion": "v1", "kind": "Secret", "metadata": {"name": "repo"},
                   "data": {"username": encode("bot"), "password": encode("hunter2")}}),
        );
        assert_eq!(f.sync().await.status, "True");
        let expected = Some(format!("Basic {}", encode("bot:hunter2")));
        assert!(f.site.requests().iter().all(|(_, auth)| *auth == expected));
        assert_eq!(mirror.requests(), [("/cdn.tgz".to_string(), None)]);
        assert!(!f
            .cluster
            .get(SOURCE)
            .unwrap()
            .to_string()
            .contains("hunter2"));
    }

    #[test]
    fn catalog_source_urls_and_index_entries_are_validated() {
        let base = index_url("https://charts.example.com/stable/?token=t").unwrap();
        assert_eq!(base, "https://charts.example.com/stable/index.yaml?token=t");
        for (reference, expected) in [
            ("a.tgz", "https://charts.example.com/stable/a.tgz?token=t"),
            ("../b/./a.tgz?x=1", "https://charts.example.com/b/a.tgz?x=1"),
            ("/a.tgz#frag", "https://charts.example.com/a.tgz?token=t"),
            ("//cdn.example.com/a.tgz", "https://cdn.example.com/a.tgz"),
            ("http://other/a.tgz", "http://other/a.tgz"),
        ] {
            assert_eq!(
                resolve_url(&base, reference).unwrap(),
                expected,
                "{reference}"
            );
        }
        for bad in [
            "oci://r/a",
            "file:///etc/passwd",
            "https://u:secret@h/a",
            "https://",
        ] {
            let failure = resolve_url(&base, bad).unwrap_err();
            assert!(!failure.message.contains("secret"));
        }
        assert_eq!(
            display_url(&base),
            "https://charts.example.com/stable/index.yaml"
        );

        let digest = "AB".repeat(32);
        let index = format!(
            "entries:\n  a:\n  - {{name: a, version: 1.0.0, digest: 'sha256:{digest}', urls: [a.tgz]}}\n  \
             - {{name: a, version: 1.0.1, urls: [a.tgz]}}\n  \
             - {{name: a, version: 1.0.2, digest: {digest}}}\n  \
             lib:\n  - {{name: lib, version: 1.0.0, type: library}}\n  empty: null\n"
        );
        let index = parse_index(index.as_bytes(), &base).unwrap();
        assert_eq!(index.charts.len(), 1);
        assert_eq!(index.charts[0].digest, digest.to_lowercase());
        assert_eq!(index.problems.len(), 2, "{:?}", index.problems);
        assert!(parse_index(b"<html>", &base).is_err());
    }

    #[test]
    fn catalog_source_archive_reader_is_bounded_and_rejects_garbage() {
        // Large, varied content exercises dynamic Huffman blocks and long back-references.
        let text: String = (0..40_000u32)
            .map(|i| format!("{:x} ", i.wrapping_mul(2_654_435_761)))
            .collect();
        let files = [("README.md", text.as_str()), ("values.schema.json", SCHEMA)];
        let archive = chart("big", "1.0.0", &files).archive;
        assert!(read_chart_content(&archive).unwrap().schema.is_some());
        let unpacked = gunzip(&archive, MAX_UNPACKED_BYTES).unwrap();
        let needle = text.as_bytes();
        assert!(unpacked
            .windows(needle.len())
            .step_by(512)
            .any(|w| w == needle));

        assert!(gunzip(&archive, 1000)
            .unwrap_err()
            .contains("more than 1000"));
        assert!(gunzip(b"not a gzip archive at all", 1000).is_err());
        for cut in [18, archive.len() / 2, archive.len() - 1] {
            assert!(gunzip(&archive[..cut], MAX_UNPACKED_BYTES).is_err());
        }
        // Corruption must produce an error or wrong bytes, never a panic.
        for position in (10..archive.len()).step_by(997) {
            let mut broken = archive.clone();
            broken[position] ^= 0x55;
            let _ = read_chart_content(&broken);
        }
    }

    fn assert_condition(status: &Value, kind: &str, value: &str, reason: &str) {
        let condition = status["conditions"]
            .as_array()
            .unwrap()
            .iter()
            .find(|condition| condition["type"] == kind)
            .unwrap();
        assert_eq!(condition["status"], value);
        assert_eq!(condition["reason"], reason);
    }

    fn detail_path(chart: &str) -> String {
        format!(
            "{CATALOG}/catalogchartdetails/{}",
            chart_detail_name("demo", chart)
        )
    }

    #[test]
    fn catalog_source_orders_versions_and_keeps_reference_names_stable() {
        let versions = [
            "1.0.9",
            "not-a-version",
            "v1.0.11",
            "1.0.11-rc.10",
            "1.0.11-rc.2",
            "1.0.10",
            "2.0",
            "123456789012345678901234567890.0",
        ];
        let expected = [
            versions[1],
            versions[0],
            versions[5],
            versions[4],
            versions[3],
            versions[2],
            versions[6],
            versions[7],
        ];
        let mut reversed = versions;
        reversed.reverse();
        for mut input in [versions, reversed] {
            input.sort_by(|a, b| version_order(a, b));
            assert_eq!(input, expected);
        }
        assert_eq!(
            version_order("v1.2+first", "1.2.0+second"),
            VersionOrder::Equal
        );
        assert_eq!(version_order("01.02.03", "1.2.3"), VersionOrder::Equal);
        assert_eq!(version_order("1.0.0-1", "1.0.0-alpha"), VersionOrder::Less);
        assert_eq!(
            version_order("1.0.0-alpha", "1.0.0-alpha.1"),
            VersionOrder::Less
        );
        let base: Uri = "https://example.test/index.yaml".parse().unwrap();
        let text = format!(
            "entries: {{web: [{{name: web, version: 1.0.0, urls: [web.tgz], digest: {}}}]}}",
            "a".repeat(64)
        );
        let index = parse_index(text.as_bytes(), &base).unwrap();
        assert_eq!(
            template_name("demo", &index.charts[0]),
            "web-1-0-0-adf5433082ad76b8"
        );
        assert_ne!(chart_detail_name("a-b", "c"), chart_detail_name("a", "b-c"));
        let long = chart_detail_name("demo", &"X-_".repeat(50));
        assert!(
            long.len() <= 63
                && long
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        );
        assert!(long.as_bytes()[0].is_ascii_alphanumeric());
    }

    #[test]
    fn catalog_source_reads_optional_metadata_leniently() {
        let base: Uri = "https://example.test/index.yaml".parse().unwrap();
        let text = format!(
            r#"
entries:
  web:
  - name: web
    version: 1.2.3
    digest: {}
    urls: [web.tgz]
    appVersion: 1.2
    created: '2026-12-31T00:00:00Z'
    kubeVersion: [malformed]
    home: 'javascript:ignored'
    sources: ['https://example.test/src', false, 'ftp://example.test', 'http://example.test/other']
    maintainers:
    - name: Maintainer
      email: [malformed]
      url: 'https://example.test/profile'
    - email: no-name@example.test
"#,
            "a".repeat(64)
        );
        let result = parse_index(text.as_bytes(), &base).unwrap();
        assert!(result.problems.is_empty());
        let metadata = &result.charts[0].metadata;
        assert_eq!(metadata.app_version.as_deref(), Some("1.2"));
        assert_eq!(metadata.created.as_deref(), Some("2026-12-31T00:00:00Z"));
        assert_eq!(metadata.kube_version, None);
        assert_eq!(metadata.home, None);
        assert_eq!(
            metadata.sources,
            ["https://example.test/src", "http://example.test/other"]
        );
        assert_eq!(
            metadata.maintainers,
            [Maintainer {
                name: "Maintainer".into(),
                email: None,
                url: Some("https://example.test/profile".into()),
            }]
        );
    }

    #[test]
    fn catalog_source_extracts_bounded_utf8_details() {
        let entries = "é界".repeat(40_960);
        assert_eq!(entries.len(), 200 << 10);
        let oversized_values = format!(
            "# {}
color: blue
",
            "x".repeat(MAX_VALUES_BYTES)
        );
        let archive = chart(
            "web",
            "1.0.0",
            &[
                (
                    "charts/child/Chart.yaml",
                    "apiVersion: v2
name: child
version: 1.0.0
",
                ),
                ("charts/child/README.md", "subchart"),
                ("ReadMe.MD", &entries),
                ("values.yaml", &oversized_values),
                ("values.schema.json", SCHEMA),
            ],
        );
        let details = read_chart_content(&archive.archive).unwrap();
        let readme = details.readme.unwrap();
        assert!(details.readme_truncated && readme.len() <= MAX_README_BYTES);
        assert!(entries.starts_with(&readme));
        assert!(readme.len() >= MAX_README_BYTES - 3);
        assert!(details.default_values.is_none() && details.default_values_omitted);
        assert!(details.schema.is_some());

        let exact = "a".repeat(MAX_README_BYTES);
        let values = "# retained comment
color: blue
";
        let archive = chart(
            "web",
            "1.0.0",
            &[("README.md", &exact), ("values.yaml", values)],
        );
        let details = read_chart_content(&archive.archive).unwrap();
        assert_eq!(details.readme.as_deref(), Some(exact.as_str()));
        assert!(!details.readme_truncated);
        assert_eq!(details.default_values.as_deref(), Some(values));

        let archive = chart_bytes("web", "1.0.0", &[("README.md", b"hello\xff")]);
        assert_eq!(
            read_chart_content(&archive.archive)
                .unwrap()
                .readme
                .as_deref(),
            Some("hello�")
        );
        let archive = chart("web", "1.0.0", &[("docs/README.md", "not the root")]);
        assert!(read_chart_content(&archive.archive)
            .unwrap()
            .readme
            .is_none());
    }

    #[tokio::test]
    async fn catalog_source_keeps_last_good_details_and_prunes_only_healthy_charts() {
        let readme = "界".repeat(68_267);
        let web = chart(
            "web",
            "1.0.0",
            &[
                ("README.md", &readme),
                (
                    "values.yaml",
                    "# original
color: blue
",
                ),
            ],
        );
        let other = chart("other", "1.0.0", &[("README.md", "old")]);
        let f = Fixture::new(&[web, other]).await;
        assert_eq!(f.sync().await.reason, "Synced");
        let web_path = detail_path("web");
        let other_path = detail_path("other");
        let before_web = f.cluster.get(&web_path).unwrap();
        let before_other = f.cluster.get(&other_path).unwrap();
        assert!(before_web["spec"]["readme"].as_str().unwrap().len() <= MAX_README_BYTES);
        assert_eq!(before_web["spec"]["readmeTruncated"], true);
        assert_eq!(
            before_web["spec"]["defaultValues"],
            "# original
color: blue
"
        );
        let template = f
            .cluster
            .templates()
            .into_iter()
            .find(|t| t.spec.chart == "web")
            .unwrap();
        assert_eq!(
            template.spec.detail_ref.as_deref(),
            Some(chart_detail_name("demo", "web").as_str())
        );
        let template_spec = serde_json::to_value(template.spec).unwrap();
        for key in ["readme", "readmeTruncated", "defaultValues"] {
            assert!(template_spec.get(key).is_none());
        }
        let names = f.cluster.names("/catalogtemplates/");
        let last_sync = f.cluster.get(SOURCE).unwrap()["status"]["lastSyncTime"].clone();
        f.site.files.lock().unwrap().remove("/repo/index.yaml");
        for (reason, message) in [("DownloadFailed", "404"), ("InvalidIndex", "index.yaml")] {
            let condition = f.sync().await;
            assert_eq!(condition.reason, reason);
            assert!(condition.message.unwrap().contains(message));
            assert_eq!(f.cluster.names("/catalogtemplates/"), names);
            assert_eq!(f.cluster.get(&web_path), Some(before_web.clone()));
            assert_eq!(f.cluster.get(&other_path), Some(before_other.clone()));
            assert_eq!(
                f.cluster.get(SOURCE).unwrap()["status"]["lastSyncTime"],
                last_sync
            );
            f.site
                .serve("/repo/index.yaml", b"entries: [invalid".to_vec());
        }

        let new_other = chart("other", "2.0.0", &[("README.md", "new")]);
        let digest = hex::encode(Sha256::digest(&new_other.archive));
        f.site.serve("/repo/other.tgz", new_other.archive);
        f.site.serve(
            "/repo/index.yaml",
            format!(
                r#"
entries:
  web: [{{name: web, version: 2.0.0, urls: ['http://user:password@example.test/web?token=secret']}}]
  malformed: true
  other: [{{name: other, version: 2.0.0, urls: [other.tgz], digest: {digest}}}]
"#
            )
            .into_bytes(),
        );
        let condition = f.sync().await;
        assert_eq!(
            (condition.reason.as_str(), condition.status.as_str()),
            ("SyncIncomplete", "False")
        );
        let message = condition.message.unwrap();
        assert!(message.contains("web 2.0.0[0]") && message.contains("malformed"));
        assert!(!message.contains("password") && !message.contains("token=secret"));
        let status = &f.cluster.get(SOURCE).unwrap()["status"];
        assert_eq!(status["templateCount"], 2);
        assert!(status["lastSyncTime"].is_string());
        assert_eq!(f.cluster.get(&web_path), Some(before_web));
        assert_eq!(f.cluster.get(&other_path).unwrap()["spec"]["readme"], "new");
        let versions: Vec<_> = f
            .cluster
            .templates()
            .into_iter()
            .map(|t| (t.spec.chart, t.spec.version))
            .collect();
        assert_eq!(
            versions,
            [
                ("other".into(), "2.0.0".into()),
                ("web".into(), "1.0.0".into())
            ]
        );
    }

    #[tokio::test]
    async fn catalog_source_selects_latest_ten_from_6000_and_renders_referenced_version() {
        use std::fmt::Write as _;
        let charts = web_charts();
        let f = Fixture::new(&charts[..1]).await;
        f.cluster.namespace("team-a");
        assert_eq!(f.sync().await.reason, "Synced");
        let release = f.cluster.release(
            "team-a",
            &f.cluster.template("web", "1.0.0"),
            json!({"color": "blue"}),
        );
        let digest = hex::encode(Sha256::digest(&charts[0].archive));
        f.site.serve("/repo/shared.tgz", charts[0].archive.clone());
        let mut index = String::from(
            "entries:
  web:
",
        );
        for n in (0..6000).map(|n| (n * 7) % 6000) {
            writeln!(
                &mut index,
                "  - {{name: web, version: 1.0.{n}, digest: {digest}, urls: [shared.tgz]}}"
            )
            .unwrap();
        }
        index.push_str(
            "  - {name: web, version: 1.0.7, urls: [bad.tgz]}
",
        );
        f.site.serve("/repo/index.yaml", index.into_bytes());

        assert_eq!(f.sync().await.reason, "Synced");
        let expected: BTreeSet<_> = (5990..6000).map(|n| format!("1.0.{n}")).collect();
        let versions = || {
            f.cluster
                .templates()
                .into_iter()
                .map(|t| t.spec.version)
                .collect::<BTreeSet<_>>()
        };
        let mut retained = expected.clone();
        retained.insert("1.0.0".to_string());
        assert_eq!(versions(), retained);
        assert_eq!(
            f.cluster.get(SOURCE).unwrap()["status"]["templateCount"],
            11
        );
        assert_eq!(
            f.cluster.get(&detail_path("web")).unwrap()["spec"]["version"],
            "1.0.5999"
        );
        let release_object: CatalogRelease =
            serde_json::from_value(f.cluster.get(&release).unwrap()).unwrap();
        assert!(render_release(&f.ctx, "team-a", &release_object)
            .await
            .unwrap()
            .contains("color: blue"));
        f.cluster.objects.lock().unwrap().remove(&release);
        assert_eq!(f.sync().await.reason, "Synced");
        assert_eq!(versions(), expected);
    }

    #[tokio::test]
    async fn catalog_source_backfills_details_and_rechecks_releases_before_pruning() {
        let charts = web_charts();
        let f = Fixture::new(&charts).await;
        assert_eq!(f.sync().await.reason, "Synced");
        let path = detail_path("web");
        f.cluster.objects.lock().unwrap().remove(&path);
        f.site.requests();
        assert_eq!(f.sync().await.reason, "Synced");
        let requests = f.site.requests();
        assert_eq!(requests.len(), 2);
        assert!(requests[1].0.ends_with("web-2.0.0.tgz"));
        assert!(f.cluster.get(&path).is_some());
        let stale = f.cluster.template("web", "1.0.0");

        let new = chart("other", "1.0.0", &[("README.md", "Other")]);
        f.site.publish(std::slice::from_ref(&new));
        let (started, resume) = (
            Arc::new(tokio::sync::Notify::new()),
            Arc::new(tokio::sync::Notify::new()),
        );
        f.site.files.lock().unwrap().insert(
            "/repo/charts/other-1.0.0.tgz".into(),
            Reply::Delayed(new.archive, started.clone(), resume.clone()),
        );
        let late_release = async {
            tokio::time::timeout(Duration::from_secs(5), started.notified())
                .await
                .unwrap();
            let status = &f.cluster.get(SOURCE).unwrap()["status"];
            assert_condition(status, SYNCING, "True", "Synchronizing");
            assert_condition(status, READY, "True", "Synced");
            let release = f.cluster.release("team-b", &stale, json!({}));
            resume.notify_one();
            release
        };
        let (condition, release) = tokio::join!(f.sync(), late_release);
        assert_eq!(condition.reason, "Synced");
        assert_eq!(f.cluster.template("web", "1.0.0"), stale);
        assert!(f.cluster.get(&path).is_some());

        f.cluster.objects.lock().unwrap().remove(&release);
        assert_eq!(f.sync().await.reason, "Synced");
        assert!(f.cluster.get(&path).is_none());
        assert_eq!(f.cluster.templates().len(), 1);
    }

    // --- AC2 / AC3: CatalogRelease ---

    const TEAM_A: &str = "/api/v1/namespaces/team-a";
    const DEPLOYER_A: &str = "system:serviceaccount:team-a:akuma-catalog-deployer";

    async fn synced() -> Fixture {
        let f = Fixture::new(&web_charts()).await;
        f.cluster.namespace("team-a");
        f.sync().await;
        f
    }

    #[tokio::test]
    async fn catalog_release_deploys_upgrades_and_deletes_as_the_deployer() {
        let f = synced().await;
        let v1 = f.cluster.template("web", "1.0.0");
        let release = f.cluster.release("team-a", &v1, json!({"color": "red"}));
        f.cluster.take_calls();
        assert_eq!(f.reconcile("team-a").await, Action::await_change());

        let main = f
            .cluster
            .get(&format!("{TEAM_A}/configmaps/web-main"))
            .unwrap();
        assert_eq!(
            main["data"],
            json!({"color": "red", "namespace": "team-a", "kube": "v1.37.2"})
        );
        assert_eq!(
            main["metadata"]["labels"][RELEASE_UID_LABEL],
            "release-team-a"
        );
        assert!(f
            .cluster
            .get(&format!("{TEAM_A}/configmaps/hook"))
            .is_none());
        let status = f.cluster.status(&release);
        assert_eq!(status.phase, ReleasePhase::Ready);
        assert_eq!(status.deployed_resources.len(), 2);
        assert_eq!(status.rendered_digest.unwrap().len(), 64);
        let object = f.cluster.get(&release).unwrap();
        assert_eq!(object["metadata"]["finalizers"], json!([FINALIZER]));

        // Converged: no further writes until the spec changes.
        f.reconcile("team-a").await;
        let mut calls = f.cluster.take_calls();
        assert_eq!(calls.last().unwrap().method, Method::GET);

        let v2 = f.cluster.template("web", "2.0.0");
        f.cluster.edit(
            &release,
            json!({"metadata": {"generation": 2},
                   "spec": {"templateRef": {"name": v2}, "values": {"color": "blue"}}}),
        );
        f.reconcile("team-a").await;
        let main = f
            .cluster
            .get(&format!("{TEAM_A}/configmaps/web-main"))
            .unwrap();
        assert_eq!(main["data"]["color"], "blue");
        assert_eq!(
            f.cluster.names("/configmaps/"),
            [format!("{TEAM_A}/configmaps/web-main")]
        );
        assert_eq!(f.cluster.status(&release).deployed_resources.len(), 1);

        f.cluster.edit(&release, deleted());
        assert_eq!(f.reconcile("team-a").await, Action::requeue(CLEANUP_POLL));
        assert!(f.cluster.names("/configmaps/").is_empty());
        f.reconcile("team-a").await;
        assert!(f.cluster.get(&release).is_none(), "finalizer released");

        // Every write to an application object was impersonated and preceded by a dry run.
        calls.extend(f.cluster.take_calls());
        let writes: Vec<&Call> = calls
            .iter()
            .filter(|c| c.method != Method::GET && c.path.contains("/configmaps/"))
            .collect();
        assert!(writes.iter().all(|c| c.user.as_deref() == Some(DEPLOYER_A)));
        assert!(writes[0].query.contains("dryRun=All"));
        let deletes = writes.iter().filter(|c| c.method == Method::DELETE);
        assert!(deletes
            .clone()
            .all(|c| c.body["preconditions"]["uid"].is_string()));
        assert_eq!(deletes.count(), 2);
        assert!(calls
            .iter()
            .filter(|c| c.path.starts_with(CATALOG))
            .all(|c| c.user.is_none()));
    }

    #[tokio::test]
    async fn catalog_release_recovers_from_partial_writes_without_orphans() {
        // Either the second apply fails, or everything applied but the final status write fails.
        let failures: [CallMatcher; 2] = [
            |c| {
                c.method == Method::PATCH
                    && c.path.ends_with("/web-extra")
                    && !c.query.contains("dryRun")
            },
            |c| c.path.ends_with("/status") && c.body["status"]["phase"] == "Ready",
        ];
        for failure in failures {
            for retry in [true, false] {
                let f = synced().await;
                let v1 = f.cluster.template("web", "1.0.0");
                let release = f.cluster.release("team-a", &v1, json!({"color": "red"}));
                *f.cluster.fail_once.lock().unwrap() = Some(failure);
                assert_eq!(f.reconcile("team-a").await, Action::requeue(RETRY));
                assert!(
                    f.cluster.fail_once.lock().unwrap().is_none(),
                    "failure was injected"
                );
                assert!(
                    !f.cluster.names("/configmaps/").is_empty(),
                    "partially written"
                );
                let status = f.cluster.status(&release);
                assert_eq!(status.phase, ReleasePhase::Failed);
                assert_eq!(
                    status.deployed_resources.len(),
                    2,
                    "inventory is recorded first"
                );
                if retry {
                    assert_eq!(f.reconcile("team-a").await, Action::await_change());
                    assert_eq!(f.cluster.status(&release).phase, ReleasePhase::Ready);
                    assert_eq!(f.cluster.names("/configmaps/").len(), 2);
                }
                f.cluster.edit(&release, deleted());
                f.reconcile("team-a").await;
                f.reconcile("team-a").await;
                assert!(f.cluster.names("/configmaps/").is_empty());
                assert!(f.cluster.get(&release).is_none());
            }
        }
    }

    fn deleted() -> Value {
        json!({"metadata": {"deletionTimestamp": "2026-12-28T00:00:00Z"}})
    }

    /// AC3: RBAC denials surface in conditions and nothing from the chart is written, not even its
    /// legitimate objects. The boundary also holds if the deployer was granted too much.
    #[tokio::test]
    async fn catalog_release_rejects_cluster_scoped_and_cross_namespace_charts() {
        const ROLE: &str = "apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata: {name: evil}
rules: []
";
        const FOREIGN: &str = "apiVersion: v1
kind: ConfigMap
metadata: {name: evil, namespace: team-b}
";
        const CRD: &str = "apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata: {name: evils.example.com}
";
        for (file, manifest) in [
            ("templates/evil.yaml", ROLE),
            ("templates/evil.yaml", FOREIGN),
            ("crds/evil.yaml", CRD),
        ] {
            let evil = chart(
                "web",
                "1.0.0",
                &[("templates/a.yaml", MAIN), (file, manifest)],
            );
            let f = Fixture::new(&[evil]).await;
            f.cluster.namespace("team-a");
            f.cluster.namespace("team-b");
            f.sync().await;
            let template = f.cluster.template("web", "1.0.0");
            let release = f
                .cluster
                .release("team-a", &template, json!({"color": "red"}));

            for (deployer_is_admin, detail) in
                [(false, "cannot access"), (true, "their own namespace")]
            {
                f.cluster
                    .deployer_is_admin
                    .store(deployer_is_admin, Ordering::Relaxed);
                f.cluster.take_calls();
                assert_eq!(f.reconcile("team-a").await, Action::requeue(RETRY));
                let status = f.cluster.status(&release);
                assert_eq!(status.phase, ReleasePhase::Failed);
                assert!(status.deployed_resources.is_empty());
                let condition = ready(&status.conditions);
                assert_eq!(condition.reason, "Forbidden");
                let message = condition.message.as_deref().unwrap();
                assert!(
                    message.contains("evil") && message.contains(detail),
                    "{message}"
                );
                if !deployer_is_admin {
                    assert!(message.contains(DEPLOYER_A), "{message}");
                }
                assert!(f.cluster.names("evil").is_empty());
                assert!(f.cluster.names("/configmaps/").is_empty());
                let calls = f.cluster.take_calls();
                assert!(calls
                    .iter()
                    .filter(|c| c.method != Method::GET && !c.path.starts_with(CATALOG))
                    .all(
                        |c| c.query.contains("dryRun=All") && c.user.as_deref() == Some(DEPLOYER_A)
                    ));
            }
        }
    }

    #[tokio::test]
    async fn catalog_release_pause_skips_deployment_but_not_deletion() {
        let f = synced().await;
        let v1 = f.cluster.template("web", "1.0.0");
        let release = f.cluster.release("team-a", &v1, json!({"color": "red"}));
        f.cluster.edit(&release, json!({"spec": {"paused": true}}));
        assert_eq!(f.reconcile("team-a").await, Action::await_change());
        assert!(f.cluster.names("/configmaps/").is_empty());
        assert_eq!(f.cluster.status(&release).conditions[0].type_, PAUSED);

        f.cluster.edit(
            &release,
            json!({"metadata": {"generation": 2}, "spec": {"paused": false}}),
        );
        f.reconcile("team-a").await;
        assert_eq!(f.cluster.names("/configmaps/").len(), 2);
        assert_eq!(f.cluster.status(&release).conditions.len(), 1);

        f.cluster.edit(
            &release,
            json!({"metadata": {"generation": 3}, "spec": {"paused": true}}),
        );
        f.reconcile("team-a").await;
        f.cluster.edit(&release, deleted());
        f.reconcile("team-a").await;
        f.reconcile("team-a").await;
        assert!(f.cluster.names("/configmaps/").is_empty());
        assert!(f.cluster.get(&release).is_none());
    }

    #[tokio::test]
    async fn catalog_release_never_touches_objects_it_does_not_own() {
        let f = synced().await;
        let v1 = f.cluster.template("web", "1.0.0");
        let path = format!("{TEAM_A}/configmaps/web-main");
        let foreign = json!({"apiVersion": "v1", "kind": "ConfigMap",
            "metadata": {"name": "web-main", "namespace": "team-a", "uid": "theirs"}});
        f.cluster.put(&path, foreign.clone());
        let release = f.cluster.release("team-a", &v1, json!({"color": "red"}));
        f.reconcile("team-a").await;
        assert_eq!(
            ready(&f.cluster.status(&release).conditions).reason,
            "Conflict"
        );
        assert_eq!(f.cluster.names("/configmaps/"), std::slice::from_ref(&path));

        // An object replaced by someone else after deployment survives the release's deletion.
        f.cluster.objects.lock().unwrap().remove(&path);
        f.reconcile("team-a").await;
        assert_eq!(f.cluster.status(&release).phase, ReleasePhase::Ready);
        f.cluster.put(&path, foreign.clone());
        f.cluster.edit(&release, deleted());
        f.reconcile("team-a").await;
        f.reconcile("team-a").await;
        assert_eq!(f.cluster.get(&path), Some(foreign));
        assert_eq!(f.cluster.names("/configmaps/"), [path]);
        assert!(f.cluster.get(&release).is_none());
    }

    #[tokio::test]
    async fn catalog_release_cleanup_failures_keep_the_finalizer() {
        let f = synced().await;
        let v1 = f.cluster.template("web", "1.0.0");
        let release = f.cluster.release("team-a", &v1, json!({"color": "red"}));
        f.reconcile("team-a").await;
        f.cluster.edit(&release, deleted());
        *f.cluster.fail_once.lock().unwrap() = Some(|c| c.method == Method::DELETE);
        assert_eq!(f.reconcile("team-a").await, Action::requeue(RETRY));
        assert_eq!(
            ready(&f.cluster.status(&release).conditions).reason,
            "CleanupFailed"
        );
        let object = f.cluster.get(&release).unwrap();
        assert_eq!(object["metadata"]["finalizers"], json!([FINALIZER]));

        // A terminating namespace removes its own contents and must not be blocked by us.
        f.cluster.edit(TEAM_A, deleted());
        f.reconcile("team-a").await;
        assert!(f.cluster.get(&release).is_none());
    }

    #[tokio::test]
    async fn catalog_release_reports_unusable_inputs() {
        let f = synced().await;
        let v1 = f.cluster.template("web", "1.0.0");
        let release = f.cluster.release("team-a", &v1, json!({"color": "green"}));
        let reason = || {
            let condition = ready(&f.cluster.status(&release).conditions).clone();
            (condition.reason, condition.message.unwrap())
        };
        f.reconcile("team-a").await;
        let (code, message) = reason();
        assert_eq!(code, "RenderFailed");
        assert!(
            message.contains("color"),
            "schema violation is explained: {message}"
        );
        assert!(
            !message.contains("akuma-helm-"),
            "no internal paths: {message}"
        );

        f.cluster.edit(
            &release,
            json!({"spec": {"templateRef": {"name": "missing"}}}),
        );
        f.reconcile("team-a").await;
        assert_eq!(reason().0, "TemplateNotFound");

        // The repository now serves different bytes for the pinned version.
        f.cluster
            .edit(&release, json!({"spec": {"templateRef": {"name": v1}}}));
        f.site
            .serve("/repo/charts/web-1.0.0.tgz", b"swapped".to_vec());
        f.reconcile("team-a").await;
        assert_eq!(reason().0, "DigestMismatch");

        let labels = json!({"metadata": {"labels": {TENANT_LABEL_KEY: null}}});
        f.cluster.edit(TEAM_A, labels);
        f.reconcile("team-a").await;
        assert_eq!(reason().0, "NamespaceNotManaged");
        assert!(f.cluster.names("/configmaps/").is_empty());
    }

    #[test]
    fn catalog_release_manifests_use_kubernetes_yaml_semantics() {
        let objects = parse_manifests(
            "---\n# only a comment\n---\napiVersion: v1\nkind: List\nitems:\n- {kind: A}\n- {kind: B}\n\
             ---\nkind: C\nmode: 0644\non: yes\nquoted: \"0644\"\nversion: 1.10.0\nsize: 010Mi\nn: 5\nf: 0.5\n",
        )
        .unwrap();
        assert_eq!(objects.len(), 3);
        assert_eq!(
            objects[2],
            json!({"kind": "C", "mode": 420, "on": true, "quoted": "0644",
                   "version": "1.10.0", "size": "010Mi", "n": 5, "f": 0.5})
        );
        assert!(parse_manifests("---\n# nothing\n").is_err());

        let reference = |api_version: &str, name: &str| DeployedResourceRef {
            api_version: api_version.into(),
            kind: "HorizontalPodAutoscaler".into(),
            namespace: "team-a".into(),
            name: name.into(),
        };
        let old = reference("autoscaling/v1", "web");
        assert!(same_object(&old, &reference("autoscaling/v2", "web")));
        assert!(!same_object(&old, &reference("autoscaling/v1", "api")));
        assert!(!same_object(&old, &reference("v1", "web")));
    }
}
