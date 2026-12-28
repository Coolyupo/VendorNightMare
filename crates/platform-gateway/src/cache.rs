use std::collections::{BTreeSet, HashMap};
use std::sync::{Arc, RwLock};

use platform_api_types::{Group, Session, User, UserPhase};
use platform_common::identity::{
    assert_safe_impersonation_identity, impersonated_group, validate_local_username, IdentityError,
    SYSTEM_AUTHENTICATED_GROUP,
};

/// Live-resolved user identity computed per request from the `User`/`Group` caches (C1, C3).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ResolvedIdentity {
    pub username: String,
    pub display_name: Option<String>,
    /// Prefixed `akuma:<group>` list returned in `SessionUser.groups`.
    pub session_groups: Vec<String>,
    /// Full `Impersonate-Group` header list (`akuma:<group>` + `system:authenticated`).
    pub impersonate_groups: Vec<String>,
}

/// Reasons why an identity cannot be impersonated.
#[derive(Debug, PartialEq, Eq)]
pub enum IdentityResolutionError {
    /// Forbidden/malformed username or group name (e.g. `system:*`, `oidc:*`).
    ForbiddenIdentity(IdentityError),
    /// User CR not present in cache.
    UserNotFound,
    /// User is disabled (`spec.disabled == true` or `status.phase == Disabled`).
    UserDisabled,
}

#[derive(Default, Debug)]
struct CacheInner {
    users: HashMap<String, User>,
    groups: HashMap<String, Group>,
    sessions: HashMap<String, Session>,
    users_synced: bool,
    groups_synced: bool,
    sessions_synced: bool,
}

/// Thread-safe informer cache for `User`, `Group`, and `Session` CRs.
#[derive(Clone, Debug, Default)]
pub struct GatewayCache {
    inner: Arc<RwLock<CacheInner>>,
}

impl GatewayCache {
    pub fn new() -> Self {
        Self::default()
    }

    /// Marks all three caches as synced (useful in offline test fixtures).
    pub fn mark_all_synced(&self) {
        let mut inner = self.inner.write().expect("cache write lock poisoned");
        inner.users_synced = true;
        inner.groups_synced = true;
        inner.sessions_synced = true;
    }

    pub fn is_ready(&self) -> bool {
        let inner = self.inner.read().expect("cache read lock poisoned");
        inner.users_synced && inner.groups_synced && inner.sessions_synced
    }

    pub fn apply_user(&self, user: User) {
        if let Some(name) = user.metadata.name.clone() {
            let mut inner = self.inner.write().expect("cache write lock poisoned");
            inner.users.insert(name, user);
        }
    }

    pub fn delete_user(&self, username: &str) {
        let mut inner = self.inner.write().expect("cache write lock poisoned");
        inner.users.remove(username);
    }

    pub fn replace_users(&self, users: HashMap<String, User>) {
        let mut inner = self.inner.write().expect("cache write lock poisoned");
        inner.users = users;
        inner.users_synced = true;
    }

    pub fn get_user(&self, username: &str) -> Option<User> {
        let inner = self.inner.read().expect("cache read lock poisoned");
        inner.users.get(username).cloned()
    }

    pub fn apply_group(&self, group: Group) {
        if let Some(name) = group.metadata.name.clone() {
            let mut inner = self.inner.write().expect("cache write lock poisoned");
            inner.groups.insert(name, group);
        }
    }

    pub fn delete_group(&self, group_name: &str) {
        let mut inner = self.inner.write().expect("cache write lock poisoned");
        inner.groups.remove(group_name);
    }

    pub fn replace_groups(&self, groups: HashMap<String, Group>) {
        let mut inner = self.inner.write().expect("cache write lock poisoned");
        inner.groups = groups;
        inner.groups_synced = true;
    }

    pub fn apply_session(&self, session: Session) {
        if let Some(hash) = session.metadata.name.clone() {
            let mut inner = self.inner.write().expect("cache write lock poisoned");
            inner.sessions.insert(hash, session);
        }
    }

    pub fn delete_session(&self, session_hash: &str) -> bool {
        let mut inner = self.inner.write().expect("cache write lock poisoned");
        inner.sessions.remove(session_hash).is_some()
    }

    pub fn get_session(&self, session_hash: &str) -> Option<Session> {
        let inner = self.inner.read().expect("cache read lock poisoned");
        inner.sessions.get(session_hash).cloned()
    }

    /// Replaces the entire session snapshot on watcher relist and returns all previously cached
    /// session hashes that are absent from `new_sessions`.
    pub fn replace_sessions(&self, new_sessions: HashMap<String, Session>) -> Vec<String> {
        let mut inner = self.inner.write().expect("cache write lock poisoned");
        let removed: Vec<String> = inner
            .sessions
            .keys()
            .filter(|k| !new_sessions.contains_key(*k))
            .cloned()
            .collect();
        inner.sessions = new_sessions;
        inner.sessions_synced = true;
        removed
    }

    /// Returns all cached session hashes belonging to `username`.
    pub fn session_hashes_for_user(&self, username: &str) -> Vec<String> {
        let inner = self.inner.read().expect("cache read lock poisoned");
        inner
            .sessions
            .iter()
            .filter(|(_, s)| s.spec.username == username)
            .map(|(h, _)| h.clone())
            .collect()
    }

    /// Resolves a user's live enabled status and `akuma:<group>` memberships from the caches.
    pub fn resolve_identity(
        &self,
        username: &str,
    ) -> Result<ResolvedIdentity, IdentityResolutionError> {
        validate_local_username(username).map_err(IdentityResolutionError::ForbiddenIdentity)?;

        let inner = self.inner.read().expect("cache read lock poisoned");
        let user = inner
            .users
            .get(username)
            .ok_or(IdentityResolutionError::UserNotFound)?;

        if is_user_disabled(user) {
            return Err(IdentityResolutionError::UserDisabled);
        }

        let mut akuma_groups = BTreeSet::new();
        for (group_name, group) in &inner.groups {
            if group.spec.members.iter().any(|m| m == username) {
                let prefixed = impersonated_group(group_name)
                    .map_err(IdentityResolutionError::ForbiddenIdentity)?;
                akuma_groups.insert(prefixed);
            }
        }

        let session_groups: Vec<String> = akuma_groups.into_iter().collect();
        let mut impersonate_groups = session_groups.clone();
        impersonate_groups.push(SYSTEM_AUTHENTICATED_GROUP.to_string());

        assert_safe_impersonation_identity(username, &impersonate_groups)
            .map_err(IdentityResolutionError::ForbiddenIdentity)?;

        Ok(ResolvedIdentity {
            username: username.to_string(),
            display_name: user.spec.display_name.clone(),
            session_groups,
            impersonate_groups,
        })
    }
}

pub fn is_user_disabled(user: &User) -> bool {
    user.spec.disabled
        || matches!(
            user.status.as_ref().map(|s| &s.phase),
            Some(UserPhase::Disabled)
        )
}
