//! Bearer-token authentication middleware for services backed by Keycloak.
//!
//! Validates RS256-signed access tokens against a Keycloak realm's JWKS endpoint and produces
//! an [`auth_core::Principal`] for downstream handlers — this crate is the Keycloak *adapter*
//! behind that IdP-agnostic contract. `Claims` below is Keycloak's own JWT wire format (its
//! `realm_access.roles` claim is a Keycloak-specific shape, not a generic OIDC concept) and is
//! deliberately kept private: nothing outside this crate should depend on it.

use auth_core::Principal;
use axum::{
    extract::{Request, State},
    http::{StatusCode, header, request::Parts},
    middleware::Next,
    response::{IntoResponse, Response},
};
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode, decode_header, jwk::JwkSet};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::sync::RwLock;

/// Claims Keycloak includes on every access token; extend as your services need more.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Claims {
    sub: String,
    iss: String,
    exp: usize,
    #[serde(default)]
    preferred_username: Option<String>,
    #[serde(default)]
    email: Option<String>,
    #[serde(default)]
    realm_access: Option<RealmAccess>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct RealmAccess {
    #[serde(default)]
    roles: Vec<String>,
}

impl From<Claims> for Principal {
    fn from(claims: Claims) -> Self {
        Self {
            subject: claims.sub,
            email: claims.email,
            display_name: claims.preferred_username,
            roles: claims
                .realm_access
                .map(|access| access.roles.into_iter().collect())
                .unwrap_or_default(),
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum AuthError {
    #[error("missing or malformed Authorization header")]
    MissingToken,
    #[error("token validation failed: {0}")]
    InvalidToken(#[from] jsonwebtoken::errors::Error),
    #[error("no matching signing key found for token")]
    UnknownKey,
    #[error("failed to fetch signing keys from Keycloak: {0}")]
    JwksFetch(#[from] reqwest::Error),
}

impl IntoResponse for AuthError {
    fn into_response(self) -> Response {
        tracing::warn!(error = %self, "rejecting request");
        (StatusCode::UNAUTHORIZED, self.to_string()).into_response()
    }
}

/// Configuration for a Keycloak realm this service trusts.
#[derive(Debug, Clone)]
pub struct KeycloakConfig {
    /// Realm issuer, e.g. `http://localhost:8080/realms/healthri`. Must match the
    /// token's `iss` claim exactly.
    pub issuer_url: String,
    /// Expected `aud` claim, when the realm's clients set one. Leave `None` to skip
    /// audience validation.
    pub audience: Option<String>,
    /// How long fetched JWKS keys are cached before being refetched.
    pub jwks_cache_ttl: Duration,
}

impl KeycloakConfig {
    #[must_use]
    pub fn jwks_url(&self) -> String {
        format!("{}/protocol/openid-connect/certs", self.issuer_url)
    }
}

#[derive(Debug)]
struct JwksCache {
    keys: HashMap<String, DecodingKey>,
    fetched_at: Instant,
}

/// Shared state that validates bearer tokens against a Keycloak realm.
///
/// Cheap to clone; wrap it in `axum::extract::State` and attach [`auth_middleware`]
/// with `axum::middleware::from_fn_with_state`.
#[derive(Debug, Clone)]
pub struct KeycloakAuth {
    config: Arc<KeycloakConfig>,
    http: reqwest::Client,
    cache: Arc<RwLock<Option<JwksCache>>>,
}

impl KeycloakAuth {
    #[must_use]
    pub fn new(config: KeycloakConfig) -> Self {
        Self {
            config: Arc::new(config),
            http: reqwest::Client::new(),
            cache: Arc::new(RwLock::new(None)),
        }
    }

    async fn decoding_key_for(&self, kid: &str) -> Result<DecodingKey, AuthError> {
        {
            let cache = self.cache.read().await;
            if let Some(entry) = cache.as_ref()
                && entry.fetched_at.elapsed() < self.config.jwks_cache_ttl
                && let Some(key) = entry.keys.get(kid)
            {
                return Ok(key.clone());
            }
        }

        let jwk_set: JwkSet = self
            .http
            .get(self.config.jwks_url())
            .send()
            .await?
            .json()
            .await?;

        let mut keys = HashMap::new();
        for jwk in &jwk_set.keys {
            if let Some(kid) = &jwk.common.key_id
                && let Ok(key) = DecodingKey::from_jwk(jwk)
            {
                keys.insert(kid.clone(), key);
            }
        }

        let key = keys.get(kid).cloned().ok_or(AuthError::UnknownKey)?;
        *self.cache.write().await = Some(JwksCache {
            keys,
            fetched_at: Instant::now(),
        });
        Ok(key)
    }

    /// Returns [`AuthError`] if the token is malformed, its signature or claims
    /// (issuer/audience/expiry) don't validate, or the realm's JWKS can't be fetched.
    async fn validate(&self, token: &str) -> Result<Claims, AuthError> {
        let header = decode_header(token)?;
        let kid = header.kid.ok_or(AuthError::UnknownKey)?;
        let decoding_key = self.decoding_key_for(&kid).await?;

        let mut validation = Validation::new(Algorithm::RS256);
        validation.set_issuer(&[&self.config.issuer_url]);
        if let Some(audience) = &self.config.audience {
            validation.set_audience(&[audience]);
        } else {
            validation.validate_aud = false;
        }

        Ok(decode::<Claims>(token, &decoding_key, &validation)?.claims)
    }
}

fn bearer_token(parts: &Parts) -> Option<&str> {
    parts
        .headers
        .get(header::AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")
}

/// Axum middleware: rejects requests without a valid Keycloak-issued bearer token.
///
/// Otherwise inserts an [`auth_core::Principal`] into the request extensions for handlers to
/// read (via `auth-core`'s generic `FromRequestParts` impl, not anything defined in this crate).
///
/// # Errors
///
/// Returns [`AuthError`] if the request has no bearer token or the token fails validation.
pub async fn auth_middleware(
    State(auth): State<KeycloakAuth>,
    mut request: Request,
    next: Next,
) -> Result<Response, AuthError> {
    let (mut parts, body) = request.into_parts();
    let token = bearer_token(&parts).ok_or(AuthError::MissingToken)?;
    let claims = auth.validate(token).await?;
    parts.extensions.insert(Principal::from(claims));
    request = Request::from_parts(parts, body);
    Ok(next.run(request).await)
}

/// Axum middleware for routes where signing in is optional.
///
/// A request with no bearer token goes through without a [`auth_core::Principal`], served as an
/// anonymous caller; one with a token is validated exactly as [`auth_middleware`] does and gets
/// its principal.
///
/// A token that is sent but fails validation (expired, wrong audience, forged) is refused, not
/// downgraded to anonymous: the caller meant to be someone, and serving them the anonymous answer
/// would hide that their session has ended.
///
/// # Errors
///
/// Returns [`AuthError`] if a bearer token is present and fails validation.
pub async fn optional_auth_middleware(
    State(auth): State<KeycloakAuth>,
    mut request: Request,
    next: Next,
) -> Result<Response, AuthError> {
    let (mut parts, body) = request.into_parts();
    if let Some(token) = bearer_token(&parts) {
        let claims = auth.validate(token).await?;
        parts.extensions.insert(Principal::from(claims));
    }
    request = Request::from_parts(parts, body);
    Ok(next.run(request).await)
}

#[cfg(test)]
mod tests {
    use super::{Claims, Principal, RealmAccess};

    #[test]
    fn maps_claims_onto_a_principal() {
        let claims = Claims {
            sub: "user-123".to_owned(),
            iss: "http://localhost:8080/realms/healthri".to_owned(),
            exp: 0,
            preferred_username: Some("alice".to_owned()),
            email: Some("alice@example.org".to_owned()),
            realm_access: Some(RealmAccess {
                roles: vec!["admin".to_owned(), "offline_access".to_owned()],
            }),
        };

        let principal = Principal::from(claims);

        assert_eq!(principal.subject, "user-123");
        assert_eq!(principal.display_name.as_deref(), Some("alice"));
        assert_eq!(principal.email.as_deref(), Some("alice@example.org"));
        assert!(principal.has_role("admin"));
        assert!(principal.has_role("offline_access"));
        assert!(!principal.has_role("curator"));
    }

    #[test]
    fn maps_missing_realm_access_to_no_roles() {
        let claims = Claims {
            sub: "user-456".to_owned(),
            iss: "http://localhost:8080/realms/healthri".to_owned(),
            exp: 0,
            preferred_username: None,
            email: None,
            realm_access: None,
        };

        let principal = Principal::from(claims);

        assert!(!principal.has_role("admin"));
        assert!(principal.roles.is_empty());
    }
}
