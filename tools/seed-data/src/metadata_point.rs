//! Fixture schemas and resources for `metadata-point-server`, and the orchestration that
//! creates them via its real HTTP API. See main.rs's module doc for the overall design and how
//! a `catalog` module would follow this same shape.
//!
//! # Idempotency
//!
//! Safe to re-run against a database that already has some or all of this seed data: each
//! [`SchemaFixture`] is looked up by `label` first, and skipped entirely (along with every
//! release and resource that comes with it) if a schema with that label already exists. There's
//! no finer-grained catch-up if a family exists but is missing a release added to its
//! [`SchemaFixture::releases`] since — wipe the database and re-run instead of relying on this
//! for that case.
//!
//! # Vendored upstream schemas
//!
//! `"DCAT-AP"` and `"Health-RI Metadata Schema"` vendor the real SHACL shapes file from every
//! major/minor GitHub release of that project (patch releases skipped — see each fixture's
//! comment below), each released in order as a new version of the *same* family, exactly as a
//! human curator would via `schema-editor`/`schema-draft-editor` in the UI. Each `.ttl` fixture's
//! header comment names its exact source tag and, where a release shipped more than one shapes
//! file, which one was chosen and why. Vendored as static fixtures rather than fetched from
//! GitHub at seed time, matching this repo's pin-to-exact-version-for-reproducibility stance.
//!
//! Example resources are only submitted against each family's *latest* release (both are
//! multi-class documents, and `resource-editor` currently only ever builds a form for a schema's
//! *first* `target_classes` entry, so there's no single instance document representative of a
//! whole release the way there would be for a single-class schema) — four `dcat:Dataset`
//! instances, hand-authored to satisfy that release's actual mandatory-property and
//! `sh:class`/`sh:node` constraints (verified against the real server via
//! `POST /resources/validate` while writing them, not just eyeballed against the SHACL).
//!
//! Each example dataset is seeded once, linked to both Health-RI 2.0.0 and DCAT-AP 3.0.0 (see
//! [`SchemaRelease::also_conforms_to`]): the server refuses a second published record for a
//! dataset IRI another record already describes, so one record carries both profiles. The
//! records type the terms they refer to (theme, access rights, legislation) as DCAT-AP expects,
//! which Health-RI does not ask for; the schemas themselves are vendored as released.

use std::collections::HashMap;

use anyhow::Context;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::config::Config;
use crate::keycloak_client;

/// One version released onto a [`SchemaFixture`]'s family, oldest first — see
/// [`SchemaFixture::releases`].
#[derive(Debug)]
struct SchemaRelease {
    version: &'static str,
    shacl: &'static str,
    resources: &'static [&'static str],
    /// Other fixtures, by `label`, whose latest release every one of `resources` also conforms
    /// to: each record is submitted linked to all of them at once, so one record of a dataset
    /// carries every profile it meets instead of one record per profile. The server refuses a
    /// record that does not conform to every schema it is submitted with, so a fixture that
    /// stops conforming fails the seed rather than being linked to fewer schemas.
    also_conforms_to: &'static [&'static str],
}

/// One metadata schema family to ensure exists, released through [`releases`](Self::releases) in
/// order — the first entry creates the family, every later entry is released as a subsequent
/// version of that same family. `extends` names other fixtures by `label` (applied to every
/// release of this family); a fixture may only extend fixtures listed *before* it in [`FIXTURES`]
/// (enforced at runtime — see [`seed`]).
#[derive(Debug)]
struct SchemaFixture {
    label: &'static str,
    abstract_schema: bool,
    extends: &'static [&'static str],
    releases: &'static [SchemaRelease],
}

const FIXTURES: &[SchemaFixture] = &[
    // Every major/minor GitHub release of SEMICeu/DCAT-AP (github.com/SEMICeu/DCAT-AP/releases),
    // oldest first; patch releases (1.2.1, 2.0.1, 2.1.1, 3.0.1) are skipped, as is the 3.0.0-hvd
    // tag (a separate High-Value-Datasets extension profile, not a version of the base spec —
    // also, being tagged as a *pre-release* of "3.0.0" in semver terms, it would sort *behind*
    // our own already-released plain "3.0.0" and be rejected by this server's
    // strictly-increasing-per-family version check regardless). "1.1" and "1.2" are recorded
    // here as "1.1.0"/"1.2.0" — their own release tags have no patch component, which this
    // server's strict-semver `version` field requires; nothing about the vendored file content
    // itself is changed.
    SchemaFixture {
        label: "DCAT-AP",
        abstract_schema: false,
        extends: &[],
        releases: &[
            // 1.1 and 1.2 are not seeded: their shapes carry no sh:targetClass, and the server
            // refuses a non-abstract schema that declares no shape a resource could be described
            // with. Their vendored files are kept in fixtures/schemas, unchanged.
            SchemaRelease {
                version: "2.0.0",
                shacl: include_str!("../fixtures/schemas/dcat-ap-2.0.0.ttl"),
                resources: &[],
                also_conforms_to: &[],
            },
            SchemaRelease {
                version: "2.1.0",
                shacl: include_str!("../fixtures/schemas/dcat-ap-2.1.0.ttl"),
                resources: &[],
                also_conforms_to: &[],
            },
            SchemaRelease {
                version: "3.0.0",
                shacl: include_str!("../fixtures/schemas/dcat-ap-3.0.0.ttl"),
                // No records of its own: the example datasets are seeded once each, with the
                // Health-RI release below, linked to this release as well.
                resources: &[],
                also_conforms_to: &[],
            },
        ],
    },
    // Every major/minor GitHub release of Health-RI/health-ri-metadata
    // (github.com/Health-RI/health-ri-metadata/releases), oldest first; patch releases (1.0.1,
    // 1.0.2, 2.0.1, 2.0.2, 2.0.3) are skipped, as are the pre-v2.0.0 beta/rc tags. v1.0.0 is also
    // skipped: unlike every release from v2.0.0 onward, it never shipped a single combined
    // shapes document (only per-class "PiecesShape" files with no whole-model bundle), and
    // assembling one ourselves would mean hand-editing/composing upstream content, which this
    // fixture set deliberately avoids — see this file's module doc.
    SchemaFixture {
        label: "Health-RI Metadata Schema",
        abstract_schema: false,
        extends: &[],
        releases: &[SchemaRelease {
            version: "2.0.0",
            shacl: include_str!("../fixtures/schemas/health-ri-metadata-2.0.0.ttl"),
            resources: &[
                include_str!("../fixtures/resources/health-ri-covid19-cohort.ttl"),
                include_str!("../fixtures/resources/health-ri-national-biobank-registry.ttl"),
                include_str!("../fixtures/resources/health-ri-ehr-linkage-dataset.ttl"),
                include_str!("../fixtures/resources/health-ri-genomics-reference-panel.ttl"),
            ],
            also_conforms_to: &["DCAT-AP"],
        }],
    },
];

/// Ensures every fixture in [`FIXTURES`] exists in `config.metadata_point_base_url`'s
/// `metadata-point-server`, creating and releasing whichever ones don't yet (every release in
/// [`SchemaFixture::releases`], in order, onto the same family), and submitting the resources
/// that come with each newly-released version.
///
/// # Errors
///
/// Returns an error if authentication fails, any HTTP call fails or gets a non-success status
/// (including a `422` SHACL validation failure — a bug in a fixture, not something to skip
/// past), a fixture has no releases, or a fixture's `extends` names a label not yet seen among
/// earlier [`FIXTURES`] entries.
pub async fn seed(client: &reqwest::Client, config: &Config) -> anyhow::Result<()> {
    let token = keycloak_client::fetch_token(
        client,
        &config.keycloak_issuer_url,
        &config.metadata_point_client_id,
        &config.seed_username,
        &config.seed_password,
    )
    .await
    .context("failed to authenticate against metadata-point-server's Keycloak client")?;

    let mut schema_ids: HashMap<&'static str, Uuid> = HashMap::new();

    for fixture in FIXTURES {
        if let Some(found) = find_schema(client, config, &token, fixture.label).await? {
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

        let (first, rest) = fixture
            .releases
            .split_first()
            .ok_or_else(|| anyhow::anyhow!("fixture '{}' has no releases", fixture.label))?;

        let id = create_schema(client, config, &token, fixture, first, &extend_schema_ids).await?;
        release_version(client, config, &token, id, first.version).await?;
        tracing::info!(label = fixture.label, version = first.version, %id, "created and released schema");
        let also = also_conforming_ids(&schema_ids, fixture.label, first)?;
        submit_resources(client, config, &token, fixture.label, id, first, &also).await?;

        for release in rest {
            open_draft(
                client,
                config,
                &token,
                id,
                fixture,
                release,
                &extend_schema_ids,
            )
            .await?;
            release_version(client, config, &token, id, release.version).await?;
            tracing::info!(label = fixture.label, version = release.version, %id, "released additional version");
            let also = also_conforming_ids(&schema_ids, fixture.label, release)?;
            submit_resources(client, config, &token, fixture.label, id, release, &also).await?;
        }

        schema_ids.insert(fixture.label, id);
    }

    Ok(())
}

/// The ids of the fixtures `release`'s records also conform to, which must be seeded already.
fn also_conforming_ids(
    schema_ids: &HashMap<&'static str, Uuid>,
    label: &str,
    release: &SchemaRelease,
) -> anyhow::Result<Vec<Uuid>> {
    release
        .also_conforms_to
        .iter()
        .map(|other| {
            schema_ids.get(other).copied().ok_or_else(|| {
                anyhow::anyhow!(
                    "fixture '{label}' {} records also conform to '{other}', which must be listed \
                     earlier in FIXTURES",
                    release.version,
                )
            })
        })
        .collect()
}

async fn submit_resources(
    client: &reqwest::Client,
    config: &Config,
    token: &str,
    label: &str,
    schema_id: Uuid,
    release: &SchemaRelease,
    also_conforming: &[Uuid],
) -> anyhow::Result<()> {
    let schema_ids: Vec<Uuid> = std::iter::once(schema_id)
        .chain(also_conforming.iter().copied())
        .collect();
    for (index, resource_turtle) in release.resources.iter().enumerate() {
        submit_resource(client, config, token, &schema_ids, resource_turtle).await?;
        tracing::info!(
            label,
            version = release.version,
            resource_index = index,
            "submitted resource"
        );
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

/// One page of `GET /metadata-schemas` (the server pages every list).
#[derive(Debug, Deserialize)]
struct SchemaPage {
    items: Vec<SchemaSummary>,
    total: u64,
}

/// The most schemas the server lets a page hold.
const SCHEMA_PAGE_SIZE: u64 = 100;

/// Finds the schema whose label is exactly `label`, if any.
///
/// The server's `q` is a case-insensitive substring match over labels and target classes, so it
/// narrows the candidates but can return more than one; this pages through them and keeps the
/// exact label match.
async fn find_schema(
    client: &reqwest::Client,
    config: &Config,
    token: &str,
    label: &str,
) -> anyhow::Result<Option<SchemaSummary>> {
    let mut seen: u64 = 0;
    for page in 1_u64.. {
        let mut url = reqwest::Url::parse(&format!(
            "{}/api/metadata-schemas",
            config.metadata_point_base_url
        ))
        .context("metadata_point_base_url is not a valid URL")?;
        url.query_pairs_mut()
            .append_pair("q", label)
            .append_pair("page", &page.to_string())
            .append_pair("page_size", &SCHEMA_PAGE_SIZE.to_string());
        let response = client
            .get(url.clone())
            .bearer_auth(token)
            .send()
            .await
            .with_context(|| format!("failed to reach {url}"))?;
        let response = ensure_success(response, "listing metadata schemas").await?;
        let result = response
            .json::<SchemaPage>()
            .await
            .context("unexpected response shape from GET /metadata-schemas")?;
        seen += result.items.len() as u64;
        let exhausted = result.items.is_empty() || seen >= result.total;
        if let Some(found) = result.items.into_iter().find(|s| s.label == label) {
            return Ok(Some(found));
        }
        if exhausted {
            return Ok(None);
        }
    }
    unreachable!("the page counter is unbounded")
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
    first_release: &SchemaRelease,
    extend_schema_ids: &[Uuid],
) -> anyhow::Result<Uuid> {
    let url = format!("{}/api/metadata-schemas", config.metadata_point_base_url);
    let response = client
        .post(&url)
        .bearer_auth(token)
        .json(&CreateSchemaRequest {
            label: fixture.label,
            shacl_document: first_release.shacl,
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
struct DraftRequest<'a> {
    label: &'a str,
    shacl_document: &'a str,
    abstract_schema: bool,
    extend_schema_ids: &'a [Uuid],
}

async fn open_draft(
    client: &reqwest::Client,
    config: &Config,
    token: &str,
    schema_id: Uuid,
    fixture: &SchemaFixture,
    release: &SchemaRelease,
    extend_schema_ids: &[Uuid],
) -> anyhow::Result<()> {
    let url = format!(
        "{}/api/metadata-schemas/{schema_id}/draft",
        config.metadata_point_base_url
    );
    let response = client
        .post(&url)
        .bearer_auth(token)
        .json(&DraftRequest {
            label: fixture.label,
            shacl_document: release.shacl,
            abstract_schema: fixture.abstract_schema,
            extend_schema_ids,
        })
        .send()
        .await
        .with_context(|| format!("failed to reach {url}"))?;
    ensure_success(
        response,
        &format!(
            "opening a draft for version {} of schema {schema_id}",
            release.version
        ),
    )
    .await?;
    Ok(())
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
    version: &str,
) -> anyhow::Result<()> {
    let url = format!(
        "{}/api/metadata-schemas/{schema_id}/versions",
        config.metadata_point_base_url
    );
    let response = client
        .post(&url)
        .bearer_auth(token)
        .json(&ReleaseRequest { version })
        .send()
        .await
        .with_context(|| format!("failed to reach {url}"))?;
    ensure_success(
        response,
        &format!("releasing version {version} of schema {schema_id}"),
    )
    .await?;
    Ok(())
}

async fn submit_resource(
    client: &reqwest::Client,
    config: &Config,
    token: &str,
    schema_ids: &[Uuid],
    turtle: &str,
) -> anyhow::Result<()> {
    let joined: Vec<String> = schema_ids.iter().map(Uuid::to_string).collect();
    let url = format!(
        "{}/api/resources?schema_ids={}",
        config.metadata_point_base_url,
        joined.join(",")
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
        &format!("submitting a resource for schemas {}", joined.join(", ")),
    )
    .await?;
    Ok(())
}
