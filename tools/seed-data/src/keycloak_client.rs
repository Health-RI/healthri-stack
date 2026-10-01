//! Obtains a Resource Owner Password Credentials grant token from Keycloak for a given client —
//! the same flow the `angular-keycloak-app` skill documents for testing by hand
//! (`grant_type=password`), just automated. Generic over which Keycloak client it authenticates
//! as, so `federated-catalog-server` seeding can reuse this unchanged with its own `client_id` — see
//! main.rs's "Adding federated-catalog-server seeding later".

use anyhow::Context;
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize)]
struct TokenRequest<'a> {
    grant_type: &'a str,
    client_id: &'a str,
    username: &'a str,
    password: &'a str,
}

#[derive(Debug, Deserialize)]
struct TokenResponse {
    access_token: String,
}

/// Fetches an access token for `client_id` via the password grant, from `issuer_url`'s realm
/// (e.g. `http://localhost:8080/realms/healthri`).
///
/// # Errors
///
/// Returns an error if the token endpoint is unreachable, rejects the grant (wrong
/// credentials, or the client lacks `directAccessGrantsEnabled`), or responds with an
/// unexpected body shape.
pub async fn fetch_token(
    client: &reqwest::Client,
    issuer_url: &str,
    client_id: &str,
    username: &str,
    password: &str,
) -> anyhow::Result<String> {
    // Fixed OIDC protocol path, not environment-specific configuration — same exception
    // `keycloak-auth`'s `/protocol/openid-connect/certs` documents in AGENTS.md.
    let url = format!("{issuer_url}/protocol/openid-connect/token");

    let response = client
        .post(&url)
        .form(&TokenRequest {
            grant_type: "password",
            client_id,
            username,
            password,
        })
        .send()
        .await
        .with_context(|| format!("failed to reach Keycloak token endpoint at {url}"))?
        .error_for_status()
        .context("Keycloak rejected the password grant")?
        .json::<TokenResponse>()
        .await
        .context("Keycloak's token response was not the expected shape")?;

    Ok(response.access_token)
}
