//! Importing a file of many records, end to end: the real router and handlers over a real
//! Postgres, with the Health-RI and DCAT-AP schemas the seed tool loads and the Health-RI
//! project's own "known good" file.
//!
//! Needs a Postgres it may create a database on: set `DATABASE_URL` and run
//! `cargo test -p metadata-point-server --test resource_import -- --ignored`. Each run makes a
//! database of its own and drops it again, so it leaves nothing behind.

// A failed expectation is how a test fails, and the first test is one story told in order.
#![allow(clippy::expect_used, clippy::indexing_slicing, clippy::too_many_lines)]

use std::collections::HashSet;
use std::str::FromStr;
use std::sync::Arc;
use std::time::Duration;

use auth_core::Principal;
use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Method, Request, StatusCode};
use axum::middleware::{self, Next};
use metadata_point_server::{About, AppState, json_errors, open_router, protected_router};
use serde_json::{Value, json};
use sqlx::PgPool;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use tower::ServiceExt;
use triple_store::{QueryLimits, TripleStore};
use uuid::Uuid;

const HEALTH_RI: &str =
    include_str!("../../../tools/seed-data/fixtures/schemas/health-ri-metadata-2.0.0.ttl");
const DCAT_AP: &str = include_str!("../../../tools/seed-data/fixtures/schemas/dcat-ap-3.0.0.ttl");
const KNOWN_GOOD: &str = include_str!("fixtures/known-good.ttl");

const TURTLE: &str = "text/turtle";
const JSON: &str = "application/json";
const DCAT: &str = "http://www.w3.org/ns/dcat#";
const FIRST_DATASET: &str = "http://www.example.com/test_dataset";

struct Harness {
    router: Router,
    db: PgPool,
    admin: PgPool,
    name: String,
}

impl Harness {
    async fn start() -> Self {
        let url = std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for this test");
        let options = PgConnectOptions::from_str(&url).expect("a valid DATABASE_URL");
        let admin = PgPoolOptions::new()
            .max_connections(1)
            .connect_with(options.clone())
            .await
            .expect("connect to Postgres");
        let name = format!("metadata_point_import_{}", Uuid::new_v4().simple());
        sqlx::query(sqlx::AssertSqlSafe(format!("CREATE DATABASE {name}")))
            .execute(&admin)
            .await
            .expect("create a database");
        let db = PgPoolOptions::new()
            .max_connections(5)
            .connect_with(options.database(&name))
            .await
            .expect("connect to the new database");
        sqlx::migrate!("./migrations")
            .run(&db)
            .await
            .expect("migrations run");

        let state = AppState {
            db: db.clone(),
            triple_store: Arc::new(TripleStore::open_in_memory().expect("an in-memory store")),
            sparql_limits: QueryLimits {
                timeout: Duration::from_secs(30),
                max_results: 100,
            },
            about: Arc::new(About {
                title: "Test Metadata Point".to_owned(),
                description: "A Metadata Point for tests".to_owned(),
                publisher: "Tests".to_owned(),
            }),
        };
        let (router, _) = utoipa_axum::router::OpenApiRouter::new()
            .nest("/api", protected_router().merge(open_router()))
            .with_state(state)
            .split_for_parts();
        let router = router
            .layer(middleware::from_fn(sign_in))
            .layer(middleware::from_fn(json_errors));
        Self {
            router,
            db,
            admin,
            name,
        }
    }

    async fn finish(self) {
        self.db.close().await;
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "DROP DATABASE {} WITH (FORCE)",
            self.name
        )))
        .execute(&self.admin)
        .await
        .expect("drop the database");
    }

    async fn send(
        &self,
        method: Method,
        path: &str,
        content_type: &str,
        body: String,
    ) -> (StatusCode, Value) {
        let request = Request::builder()
            .method(method)
            .uri(format!("/api{path}"))
            .header("content-type", content_type)
            .body(Body::from(body))
            .expect("a request");
        let response = self
            .router
            .clone()
            .oneshot(request)
            .await
            .expect("a response");
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("a body");
        let value = serde_json::from_slice(&bytes)
            .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
        (status, value)
    }

    /// Creates a schema from `shacl` and releases it as 1.0.0, returning its id.
    async fn release_schema(&self, label: &str, shacl: &str) -> String {
        let (status, created) = self
            .send(
                Method::POST,
                "/metadata-schemas",
                JSON,
                json!({ "label": label, "shacl_document": shacl }).to_string(),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "create {label}: {created}");
        let id = created["id"].as_str().expect("an id").to_owned();
        let (status, released) = self
            .send(
                Method::POST,
                &format!("/metadata-schemas/{id}/versions"),
                JSON,
                json!({ "version": "1.0.0" }).to_string(),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "release {label}: {released}");
        id
    }

    async fn preview(&self, turtle: &str) -> (StatusCode, Value) {
        self.send(
            Method::POST,
            "/resources/import/preview",
            TURTLE,
            turtle.to_owned(),
        )
        .await
    }

    async fn import(&self, turtle: &str, state: &str, records: Value) -> Value {
        let (status, result) = self
            .send(
                Method::POST,
                "/resources/import",
                JSON,
                json!({ "turtle": turtle, "state": state, "records": records }).to_string(),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "import: {result}");
        result
    }
}

/// Stands in for the Keycloak middleware: every request is an admin, who may also release schemas.
async fn sign_in(mut request: Request<Body>, next: Next) -> axum::response::Response {
    request.extensions_mut().insert(Principal {
        subject: "import-test-user".to_owned(),
        email: None,
        display_name: Some("Import Tester".to_owned()),
        roles: HashSet::from(["admin".to_owned()]),
    });
    next.run(request).await
}

fn records(plan: &Value) -> &Vec<Value> {
    plan["records"].as_array().expect("records")
}

fn of_type<'a>(plan: &'a Value, class: &str) -> Vec<&'a Value> {
    records(plan)
        .iter()
        .filter(|record| {
            record["types"]
                .as_array()
                .is_some_and(|types| types.iter().any(|t| t == class))
        })
        .collect()
}

fn find_record(plan: &Value, key: &str) -> Value {
    records(plan)
        .iter()
        .find(|record| record["key"] == key)
        .expect("a record with that key")
        .clone()
}

fn choice(record: &Value, anyway: bool) -> Value {
    let schema_ids: Vec<&Value> = record["checks"]
        .as_array()
        .expect("checks")
        .iter()
        .map(|check| &check["schema_id"])
        .collect();
    json!({ "key": record["key"], "schema_ids": schema_ids, "anyway": anyway })
}

#[tokio::test]
#[ignore = "needs Postgres: set DATABASE_URL"]
async fn a_file_of_many_records_becomes_one_record_each() {
    let harness = Harness::start().await;
    let dcat_ap = harness.release_schema("DCAT-AP", DCAT_AP).await;
    let health_ri = harness
        .release_schema("Health-RI Metadata Schema", HEALTH_RI)
        .await;

    // The outline: only how many records, which is all the form needs to say "this is several".
    let (status, outline) = harness
        .send(
            Method::POST,
            "/resources/import/outline",
            TURTLE,
            KNOWN_GOOD.to_owned(),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{outline}");
    assert_eq!(outline, json!({ "record_count": 16 }));

    // The preview: what the file holds, and nothing saved.
    let (status, plan) = harness.preview(KNOWN_GOOD).await;
    assert_eq!(status, StatusCode::OK, "{plan}");
    let datasets = of_type(&plan, &format!("{DCAT}Dataset"));
    assert_eq!(datasets.len(), 2);
    assert_eq!(of_type(&plan, &format!("{DCAT}DatasetSeries")).len(), 2);
    assert_eq!(of_type(&plan, &format!("{DCAT}Distribution")).len(), 6);
    assert_eq!(of_type(&plan, &format!("{DCAT}DataService")).len(), 2);
    let first = &find_record(&plan, FIRST_DATASET);
    assert_eq!(first["title"], "Health-RI v2 test dataset (EN)");
    let checked_against: HashSet<&str> = first["checks"]
        .as_array()
        .expect("checks")
        .iter()
        .filter_map(|check| check["schema_id"].as_str())
        .collect();
    assert_eq!(
        checked_against,
        HashSet::from([dcat_ap.as_str(), health_ri.as_str()]),
        "every schema that targets the type is offered"
    );
    let (rows,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM resources")
        .fetch_one(&harness.db)
        .await
        .expect("count");
    assert_eq!(rows, 0, "a preview saves nothing");

    // On these schemas the activities and provenance statements meet theirs; the known-good file's
    // datasets, series, distributions and services do not (language-tagged text where the
    // Health-RI shapes want `xsd:string`, required fields the file leaves out).
    let activity = find_record(&plan, "internalURI:wasGeneratedBy1");
    let statement = find_record(&plan, "internalURI:provenanceStatement1");
    assert_eq!(activity["status"], "ready");
    assert_eq!(first["status"], "invalid");

    // Two ready records, published.
    let published = json!([choice(&activity, false), choice(&statement, false)]);
    let result = harness.import(KNOWN_GOOD, "published", published).await;
    let outcomes = result["outcomes"].as_array().expect("outcomes");
    assert_eq!(outcomes.len(), 2);
    for outcome in outcomes {
        assert_eq!(outcome["outcome"], "created", "{outcome}");
        assert_eq!(outcome["state"], "published");
    }

    // One that does not conform is refused as it is, and created as a draft when asked to.
    let refused = harness
        .import(KNOWN_GOOD, "published", json!([choice(first, false)]))
        .await;
    assert_eq!(refused["outcomes"][0]["outcome"], "invalid");
    let drafted = harness
        .import(KNOWN_GOOD, "published", json!([choice(first, true)]))
        .await;
    assert_eq!(drafted["outcomes"][0]["outcome"], "created");
    assert_eq!(drafted["outcomes"][0]["state"], "draft");
    let batch = drafted["batch_id"].as_str().expect("a batch id").to_owned();

    // What was saved is one record per node, each with its own parts and a summary of its own.
    let stored: Vec<(String, Option<String>, Option<String>)> =
        sqlx::query_as("SELECT state, subject_iri, title FROM resources ORDER BY created_at, id")
            .fetch_all(&harness.db)
            .await
            .expect("rows");
    assert_eq!(stored.len(), 3);
    let dataset_row = stored
        .iter()
        .find(|row| row.1.as_deref() == Some(FIRST_DATASET))
        .expect("the dataset was saved");
    assert_eq!(dataset_row.0, "draft");
    assert_eq!(
        dataset_row.2.as_deref(),
        Some("Health-RI v2 test dataset (EN)")
    );
    let (document,): (String,) =
        sqlx::query_as("SELECT rdf_document FROM resources WHERE subject_iri = $1")
            .bind(FIRST_DATASET)
            .fetch_one(&harness.db)
            .await
            .expect("the dataset's document");
    assert!(document.contains("Health-RI v2 test dataset (EN)"));
    assert!(
        document.contains("Organization 1"),
        "its publisher comes with it"
    );
    assert!(
        !document.contains("Example dataservice"),
        "the dataset does not carry the services that serve it"
    );

    // A published record is not imported twice, and says which record it clashes with.
    let (_, again) = harness.preview(KNOWN_GOOD).await;
    let again_activity = find_record(&again, "internalURI:wasGeneratedBy1");
    assert_eq!(again_activity["status"], "already_exists");
    assert!(again_activity["existing"]["id"].is_string());
    let repeat = harness
        .import(KNOWN_GOOD, "published", json!([choice(&activity, false)]))
        .await;
    assert_eq!(repeat["outcomes"][0]["outcome"], "already_exists");

    // A key the file does not have is reported, not ignored.
    let unknown = harness
        .import(
            KNOWN_GOOD,
            "draft",
            json!([{ "key": "urn:not:there", "schema_ids": [], "anyway": false }]),
        )
        .await;
    assert_eq!(unknown["outcomes"][0]["outcome"], "unknown_record");

    // Undoing the import that made a draft removes it and keeps nothing else.
    let (status, discarded) = harness
        .send(
            Method::DELETE,
            &format!("/resources/import/{batch}"),
            JSON,
            String::new(),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{discarded}");
    assert_eq!(discarded, json!({ "deleted": 1, "kept": 0 }));
    let (left,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM resources")
        .fetch_one(&harness.db)
        .await
        .expect("count");
    assert_eq!(left, 2, "the two published records stay");

    harness.finish().await;
}

#[tokio::test]
#[ignore = "needs Postgres: set DATABASE_URL"]
async fn a_record_that_does_not_meet_its_schema_needs_anyway_and_is_then_a_draft() {
    let harness = Harness::start().await;
    harness
        .release_schema("Strict", STRICT_DATASET_SCHEMA)
        .await;
    let turtle = r#"
        @prefix dcat: <http://www.w3.org/ns/dcat#> .
        @prefix dct: <http://purl.org/dc/terms/> .
        <http://example.org/good> a dcat:Dataset ; dct:title "Good" ; dct:description "d" .
        <http://example.org/bad> a dcat:Dataset ; dct:title "Bad" .
    "#;

    let (_, plan) = harness.preview(turtle).await;
    let status_of = |key: &str| {
        records(&plan)
            .iter()
            .find(|record| record["key"] == key)
            .expect("a record")["status"]
            .clone()
    };
    assert_eq!(status_of("http://example.org/good"), "ready");
    assert_eq!(status_of("http://example.org/bad"), "invalid");
    let bad = records(&plan)
        .iter()
        .find(|record| record["key"] == "http://example.org/bad")
        .expect("bad");
    assert_eq!(bad["checks"][0]["violation_count"], 1);

    let refused = harness
        .import(turtle, "published", json!([choice(bad, false)]))
        .await;
    assert_eq!(refused["outcomes"][0]["outcome"], "invalid");
    assert_eq!(
        refused["outcomes"][0]["message"],
        "Does not conform to Strict."
    );

    let forced = harness
        .import(turtle, "published", json!([choice(bad, true)]))
        .await;
    assert_eq!(forced["outcomes"][0]["outcome"], "created");
    assert_eq!(
        forced["outcomes"][0]["state"], "draft",
        "a record created anyway is never published"
    );
    let (links,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM resource_metadata_schemas")
        .fetch_one(&harness.db)
        .await
        .expect("count");
    assert_eq!(
        links, 0,
        "and it is not linked to a schema it does not meet"
    );

    harness.finish().await;
}

#[tokio::test]
#[ignore = "needs Postgres: set DATABASE_URL"]
async fn a_file_that_is_not_turtle_is_refused_with_the_parsers_position() {
    let harness = Harness::start().await;
    let (status, body) = harness.preview("<http://a> <http://b>").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let message = body["error"].as_str().expect("a message");
    assert!(
        message.starts_with("This file is not valid Turtle: Parser error at line 1"),
        "{message}"
    );
    harness.finish().await;
}

const STRICT_DATASET_SCHEMA: &str = r"
    @prefix sh: <http://www.w3.org/ns/shacl#> .
    @prefix dcat: <http://www.w3.org/ns/dcat#> .
    @prefix dct: <http://purl.org/dc/terms/> .
    <urn:shape:Dataset> a sh:NodeShape ; sh:targetClass dcat:Dataset ;
        sh:property [ sh:path dct:title ; sh:minCount 1 ] ,
                    [ sh:path dct:description ; sh:minCount 1 ] .
";
