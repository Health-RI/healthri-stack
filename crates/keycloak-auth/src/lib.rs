//! Bearer-token authentication middleware for services backed by Keycloak.
//!
//! Validates RS256-signed access tokens against a Keycloak realm's JWKS endpoint
//! and exposes the decoded claims to downstream handlers via request extensions.

use axum::{
    extract::{FromRequestParts, Request, State},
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
pub struct Claims {
    pub sub: String,
    pub iss: String,
    pub exp: usize,
    #[serde(default)]
    pub preferred_username: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub realm_access: Option<RealmAccess>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct RealmAccess {
    #[serde(default)]
    pub roles: Vec<String>,
}

impl Claims {
    #[must_use]
    pub fn has_role(&self, role: &str) -> bool {
        self.realm_access
            .as_ref()
            .is_some_and(|access| access.roles.iter().any(|r| r == role))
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

    /// # Errors
    ///
    /// Returns [`AuthError`] if the token is malformed, its signature or claims
    /// (issuer/audience/expiry) don't validate, or the realm's JWKS can't be fetched.
    pub async fn validate(&self, token: &str) -> Result<Claims, AuthError> {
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

/// Axum middleware: rejects requests without a valid Keycloak-issued bearer token,
/// otherwise inserts [`Claims`] into the request extensions for handlers to read.
///
/// # Errors
///
/// Returns [`AuthError`] if the request has no bearer token or [`KeycloakAuth::validate`] fails.
pub async fn auth_middleware(
    State(auth): State<KeycloakAuth>,
    mut request: Request,
    next: Next,
) -> Result<Response, AuthError> {
    let (mut parts, body) = request.into_parts();
    let token = bearer_token(&parts).ok_or(AuthError::MissingToken)?;
    let claims = auth.validate(token).await?;
    parts.extensions.insert(claims);
    request = Request::from_parts(parts, body);
    Ok(next.run(request).await)
}

/// Extractor for pulling the authenticated [`Claims`] out of a handler's arguments;
/// only usable on routes behind [`auth_middleware`].
impl<S> FromRequestParts<S> for Claims
where
    S: Send + Sync,
{
    type Rejection = (StatusCode, &'static str);

    // Kept as `async fn` to match the shape of the `FromRequestParts` trait rather
    // than manually returning `impl Future`, even though this impl never awaits.
    #[allow(clippy::unused_async_trait_impl)]
    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        parts
            .extensions
            .get::<Self>()
            .cloned()
            .ok_or((StatusCode::UNAUTHORIZED, "missing authenticated claims"))
    }
}
