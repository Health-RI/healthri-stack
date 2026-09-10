//! Fixture schemas and resources for `fair-data-point-server`, and the orchestration that
//! creates them via its real HTTP API. See main.rs's module doc for the overall design and how
//! a `catalog` module would follow this same shape.
//!
//! # Idempotency
//!
//! Safe to re-run against a database that already has some or all of this seed data: each
//! [`SchemaFixture`] is looked up by `label` first, and skipped (along with the resources that
//! come with it) if a schema with that label already exists. Resources have no field of their
//! own to key a similar check off, so they're only ever submitted alongside their schema's
//! first creation — if a schema already exists, its resources are assumed to already exist too
//! from whichever run created it.

use std::collections::HashMap;

use anyhow::Context;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::config::Config;
use crate::keycloak_client;

/// One metadata schema family to ensure exists, and the resources to submit against it the
/// first time it's created. `extends` names other fixtures by `label`; a fixture may only
/// extend fixtures listed *before* it in [`FIXTURES`] (enforced at runtime — see [`seed`]).
#[derive(Debug)]
struct SchemaFixture {
    label: &'static str,
    shacl: &'static str,
    abstract_schema: bool,
    extends: &'static [&'static str],
    resources: &'static [&'static str],
}

const FIXTURES: &[SchemaFixture] = &[
    SchemaFixture {
        label: "Base Entity",
        shacl: include_str!("../fixtures/schemas/base-entity.ttl"),
        abstract_schema: true,
        extends: &[],
        resources: &[],
    },
    SchemaFixture {
        label: "Dataset",
        shacl: include_str!("../fixtures/schemas/dataset.ttl"),
        abstract_schema: false,
        extends: &["Base Entity"],
        resources: &[
            include_str!("../fixtures/resources/covid19-cohort.ttl"),
            include_str!("../fixtures/resources/national-biobank-registry.ttl"),
            include_str!("../fixtures/resources/ehr-linkage-dataset.ttl"),
            include_str!("../fixtures/resources/genomics-reference-panel.ttl"),
        ],
    },
];

/// Ensures every fixture in [`FIXTURES`] exists in `config.fdp_base_url`'s
/// `fair-data-point-server`, creating and releasing whichever ones don't yet, and submitting
/// the resources that come with each newly-created one.
///
/// # Errors
///
/// Returns an error if authentication fails, any HTTP call fails or gets a non-success status
/// (including a `422` SHACL validation failure — a bug in a fixture, not something to skip
/// past), or a fixture's `extends` names a label not yet seen among earlier [`FIXTURES`]
/// entries.
pub async fn seed(client: &reqwest::Client, config: &Config) -> anyhow::Result<()> {
    let token = keycloak_client::fetch_token(
        client,
        &config.keycloak_issuer_url,
        &config.fdp_client_id,
        &config.seed_username,
        &config.seed_password,
    )
    .await
    .context("failed to authenticate against fair-data-point-server's Keycloak client")?;

    let existing = list_schemas(client, config, &token).await?;
    let mut schema_ids: HashMap<&'static str, Uuid> = HashMap::new();

    for fixture in FIXTURES {
        if let Some(found) = existing.iter().find(|s| s.label == fixture.label) {
            tracing::info!(label = fixture.label, id = %found.id, "schema already exists, skipping");
            schema_ids.insert(fixture.label, found.id);
            continue;
        }

        let extend_schema_ids = fixture
            .extends
            .iter()
            .map(|label| {
                schema_ids.get(label).copied().ok_or_else(|| {
                    anyhow::anyhow!(
                        "fixture '{}' extends '{label}', which must be listed earlier in FIXTURES",
                        fixture.label,
                    )
                })
            })
            .collect::<anyhow::Result<Vec<_>>>()?;

        let id = create_schema(client, config, &token, fixture, &extend_schema_ids).await?;
        release_version(client, config, &token, id).await?;
        tracing::info!(label = fixture.label, %id, "created and released schema");
        schema_ids.insert(fixture.label, id);

        for (index, resource_turtle) in fixture.resources.iter().enumerate() {
            submit_resource(client, config, &token, id, resource_turtle).await?;
            tracing::info!(
                label = fixture.label,
                resource_index = index,
                "submitted resource"
            );
        }
    }

    Ok(())
}

async fn ensure_success(
    response: reqwest::Response,
    what: &str,
) -> anyhow::Result<reqwest::Response> {
    let status = response.status();
    if status.is_success() {
        return Ok(response);
    }
    let body = response.text().await.unwrap_or_default();
    anyhow::bail!("{what} failed with {status}: {body}");
}

#[derive(Debug, Deserialize)]
struct SchemaSummary {
    id: Uuid,
    label: String,
}

async fn list_schemas(
    client: &reqwest::Client,
    config: &Config,
    token: &str,
) -> anyhow::Result<Vec<SchemaSummary>> {
    let url = format!("{}/api/metadata-schemas", config.fdp_base_url);
    let response = client
        .get(&url)
        .bearer_auth(token)
        .send()
        .await
        .with_context(|| format!("failed to reach {url}"))?;
    let response = ensure_success(response, "listing metadata schemas").await?;
    response
        .json::<Vec<SchemaSummary>>()
        .await
        .context("unexpected response shape from GET /metadata-schemas")
}

#[derive(Debug, Serialize)]
struct CreateSchemaRequest<'a> {
    label: &'a str,
    shacl_document: &'a str,
    abstract_schema: bool,
    extend_schema_ids: &'a [Uuid],
}

#[derive(Debug, Deserialize)]
struct IdResponse {
    id: Uuid,
}

async fn create_schema(
    client: &reqwest::Client,
    config: &Config,
    token: &str,
    fixture: &SchemaFixture,
    extend_schema_ids: &[Uuid],
) -> anyhow::Result<Uuid> {
    let url = format!("{}/api/metadata-schemas", config.fdp_base_url);
    let response = client
        .post(&url)
        .bearer_auth(token)
        .json(&CreateSchemaRequest {
            label: fixture.label,
            shacl_document: fixture.shacl,
            abstract_schema: fixture.abstract_schema,
            extend_schema_ids,
        })
        .send()
        .await
        .with_context(|| format!("failed to reach {url}"))?;
    let response =
        ensure_success(response, &format!("creating schema '{}'", fixture.label)).await?;
    Ok(response.json::<IdResponse>().await?.id)
}

#[derive(Debug, Serialize)]
struct ReleaseRequest<'a> {
    version: &'a str,
}

async fn release_version(
    client: &reqwest::Client,
    config: &Config,
    token: &str,
    schema_id: Uuid,
) -> anyhow::Result<()> {
    let url = format!(
        "{}/api/metadata-schemas/{schema_id}/versions",
        config.fdp_base_url
    );
    let response = client
        .post(&url)
        .bearer_auth(token)
        .json(&ReleaseRequest { version: "1.0.0" })
        .send()
        .await
        .with_context(|| format!("failed to reach {url}"))?;
    ensure_success(
        response,
        &format!("releasing version 1.0.0 of schema {schema_id}"),
    )
    .await?;
    Ok(())
}

async fn submit_resource(
    client: &reqwest::Client,
    config: &Config,
    token: &str,
    schema_id: Uuid,
    turtle: &str,
) -> anyhow::Result<()> {
    let url = format!(
        "{}/api/metadata-schemas/{schema_id}/resources",
        config.fdp_base_url
    );
    let response = client
        .post(&url)
        .bearer_auth(token)
        .header(reqwest::header::CONTENT_TYPE, "text/turtle")
        .body(turtle.to_owned())
        .send()
        .await
        .with_context(|| format!("failed to reach {url}"))?;
    ensure_success(
        response,
        &format!("submitting a resource for schema {schema_id}"),
    )
    .await?;
    Ok(())
}
