use std::{env, net::SocketAddr, sync::Arc, time::Duration};

use anyhow::Context;
use axum::middleware;
use data_request_server::catalog::MetadataPointSparqlCatalog;
use data_request_server::store::{DataverseCaseStore, DataverseClient, DataverseContactDirectory};
use data_request_server::{AppState, health_router, protected_router};
use dataverse::{ClientCredentials, ClientCredentialsConfig};
use keycloak_auth::{KeycloakAuth, KeycloakConfig, auth_middleware};
use tower_http::{cors::CorsLayer, trace::TraceLayer};
use url::Url;

fn required(name: &str) -> anyhow::Result<String> {
    env::var(name).with_context(|| format!("{name} must be set"))
}

fn required_url(name: &str) -> anyhow::Result<Url> {
    Url::parse(&required(name)?).with_context(|| format!("{name} must be a valid URL"))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();

    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(
            required("DATAVERSE_REQUEST_TIMEOUT_SECS")?
                .parse()
                .context("DATAVERSE_REQUEST_TIMEOUT_SECS must be a valid u64")?,
        ))
        .build()
        .context("failed to build the HTTP client")?;
    let tokens = ClientCredentials::new(
        http.clone(),
        ClientCredentialsConfig {
            token_url: required_url("DATAVERSE_TOKEN_URL")?,
            client_id: required("DATAVERSE_CLIENT_ID")?,
            client_secret: required("DATAVERSE_CLIENT_SECRET")?,
            scope: required("DATAVERSE_SCOPE")?,
        },
    );
    let dataverse: Arc<DataverseClient> = Arc::new(dataverse::Client::new(
        http,
        required_url("DATAVERSE_BASE_URL")?,
        tokens,
    ));

    // Redirects are refused: an endpoint answering with one is not the endpoint that was configured.
    let catalog_http = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(
            required("DATASET_REQUEST_TIMEOUT_SECS")?
                .parse()
                .context("DATASET_REQUEST_TIMEOUT_SECS must be a valid u64")?,
        ))
        .build()
        .context("failed to build the catalog HTTP client")?;
    let catalog_endpoints = required("DATASET_SPARQL_ENDPOINTS")?
        .split(',')
        .map(|endpoint| {
            Url::parse(endpoint.trim()).context("DATASET_SPARQL_ENDPOINTS must be valid URLs")
        })
        .collect::<anyhow::Result<Vec<_>>>()?;
    anyhow::ensure!(
        !catalog_endpoints.is_empty(),
        "DATASET_SPARQL_ENDPOINTS must name at least one endpoint"
    );
    let catalog = MetadataPointSparqlCatalog::new(
        catalog_http,
        catalog_endpoints,
        required("DATASET_MAX_RESPONSE_BYTES")?
            .parse()
            .context("DATASET_MAX_RESPONSE_BYTES must be a valid usize")?,
    );

    let keycloak = KeycloakAuth::new(KeycloakConfig {
        issuer_url: required("KEYCLOAK_ISSUER_URL")?,
        audience: env::var("KEYCLOAK_AUDIENCE").ok(),
        jwks_cache_ttl: Duration::from_secs(300),
    });

    let state = AppState {
        store: Arc::new(DataverseCaseStore::new(Arc::clone(&dataverse))),
        contacts: Arc::new(DataverseContactDirectory::new(dataverse)),
        datasets: Arc::new(catalog),
    };

    let api =
        protected_router().route_layer(middleware::from_fn_with_state(keycloak, auth_middleware));
    let (router, _openapi) = health_router()
        .nest("/api", api)
        .with_state(state)
        .split_for_parts();
    let app = router
        .layer(TraceLayer::new_for_http())
        .layer(CorsLayer::permissive());

    let port: u16 = required("PORT")?
        .parse()
        .context("PORT must be a valid u16")?;
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    tracing::info!(%addr, "data-request-server listening");
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}
