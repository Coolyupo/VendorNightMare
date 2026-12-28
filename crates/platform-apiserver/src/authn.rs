use crate::error::Error;
use anyhow::{ensure, Result};
use axum::http::{HeaderMap, HeaderName, StatusCode};
use k8s_openapi::api::core::v1::ConfigMap;
use std::collections::BTreeMap;
#[derive(Clone)]
pub struct Headers {
    allowed: Vec<String>,
    users: Vec<String>,
    uids: Vec<String>,
    groups: Vec<String>,
    prefixes: Vec<String>,
}
#[derive(Clone, Default, Debug)]
pub struct Caller {
    pub user: String,
    pub uid: Option<String>,
    pub groups: Vec<String>,
    pub extra: BTreeMap<String, Vec<String>>,
}
impl Headers {
    pub fn parse(cm: &ConfigMap) -> Result<Self> {
        let data = cm
            .data
            .as_ref()
            .ok_or_else(|| anyhow::anyhow!("empty requestheader configuration"))?;
        let read = |key: &str| -> Result<Vec<String>> {
            Ok(serde_json::from_str(
                data.get(key).map(String::as_str).unwrap_or("[]"),
            )?)
        };
        let names = |key: &str| -> Result<Vec<String>> {
            read(key)?
                .into_iter()
                .map(|v| Ok(HeaderName::from_bytes(v.as_bytes())?.to_string()))
                .collect()
        };
        let users = names("requestheader-username-headers")?;
        ensure!(!users.is_empty(), "missing username headers");
        Ok(Self {
            allowed: read("requestheader-allowed-names")?,
            users,
            uids: names("requestheader-uid-headers")?,
            groups: names("requestheader-group-headers")?,
            prefixes: names("requestheader-extra-headers-prefix")?,
        })
    }
    pub(crate) fn verify_proxy(&self, cn: Option<&str>) -> crate::error::Result<()> {
        let unauthorized = || Error(StatusCode::UNAUTHORIZED);
        let cn = cn.ok_or_else(unauthorized)?;
        if !self.allowed.is_empty() && !self.allowed.iter().any(|n| n == cn) {
            return Err(unauthorized());
        }
        Ok(())
    }
    pub(crate) fn caller(&self, h: &HeaderMap) -> crate::error::Result<Caller> {
        let unauthorized = || Error(StatusCode::UNAUTHORIZED);
        let first = |keys: &[String]| {
            keys.iter()
                .filter_map(|k| h.get(k))
                .find_map(|v| v.to_str().ok().filter(|s| !s.is_empty()))
                .map(str::to_owned)
        };
        let mut extra: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for (k, v) in h {
            if let Some(key) = self
                .prefixes
                .iter()
                .find_map(|p| k.as_str().strip_prefix(p))
            {
                let key = percent_encoding::percent_decode_str(key)
                    .decode_utf8()
                    .map_err(|_| unauthorized())?;
                extra
                    .entry(key.into_owned())
                    .or_default()
                    .push(v.to_str().map_err(|_| unauthorized())?.to_owned());
            }
        }
        let mut groups = Vec::new();
        for k in &self.groups {
            for v in h.get_all(k) {
                groups.push(v.to_str().map_err(|_| unauthorized())?.to_owned());
            }
        }
        Ok(Caller {
            user: first(&self.users).ok_or_else(unauthorized)?,
            uid: first(&self.uids),
            groups,
            extra,
        })
    }
}
