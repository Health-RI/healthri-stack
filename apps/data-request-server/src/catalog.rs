//! Looking a dataset up in the catalog, so a request names a dataset that exists and carries the
//! title the catalog gave it rather than one the caller typed.
//!
//! [`DatasetCatalog`] is the seam: the request flow depends on it, not on how datasets are found,
//! so another catalog can be added behind it. [`MetadataPointSparqlCatalog`] asks Metadata Points through
//! their public SPARQL endpoints, which is all a Metadata Point publishes: its dataset IRIs are the
//! publisher's own subject IRIs (like `https://data.health-ri.example/datasets/...`), not URLs on
//! the Metadata Point, so there is nothing to fetch at the IRI itself.
//!
//! That also settles the SSRF question. This server never requests the identifier it is given: it
//! sends it, validated ([`DatasetIri`]), inside a query to endpoints that come from configuration.
//! Redirects are refused, each answer is bounded in time and size, and nothing from a response
//! reaches a caller except one title.

use std::fmt::Debug;

use serde::Deserialize;
use tokio::task::JoinSet;
use url::Url;

use crate::dataset::{DatasetIri, DatasetSummary};
use crate::store::BoxFuture;

const SPARQL_RESULTS_JSON: &str = "application/sparql-results+json";
const DCT_TITLE: &str = "http://purl.org/dc/terms/title";
const RDFS_LABEL: &str = "http://www.w3.org/2000/01/rdf-schema#label";
const SKOS_PREF_LABEL: &str = "http://www.w3.org/2004/02/skos/core#prefLabel";

#[derive(Debug, thiserror::Error)]
pub enum CatalogError {
    /// No endpoint answered, so nothing can be said about whether the dataset exists.
    #[error("no catalog endpoint answered")]
    Unavailable,
}

pub trait DatasetCatalog: Debug + Send + Sync {
    /// The dataset's summary, or `None` when the catalogs that answered don't know it.
    fn resolve<'a>(
        &'a self,
        iri: &'a DatasetIri,
    ) -> BoxFuture<'a, Result<Option<DatasetSummary>, CatalogError>>;
}

#[derive(Debug, Clone)]
pub struct MetadataPointSparqlCatalog {
    http: reqwest::Client,
    endpoints: Vec<Url>,
    max_response_bytes: usize,
}

#[derive(Deserialize)]
struct SparqlResults {
    results: Bindings,
}

#[derive(Deserialize)]
struct Bindings {
    bindings: Vec<Binding>,
}

#[derive(Deserialize)]
struct Binding {
    title: Option<Term>,
}

#[derive(Deserialize)]
struct Term {
    value: String,
}

/// What one endpoint said.
enum Answer {
    /// It knows the dataset, with this title if it has one.
    Found(Option<String>),
    NotKnown,
    Failed,
}

impl MetadataPointSparqlCatalog {
    /// `http` must not follow redirects (the caller builds it that way) and carries the request
    /// timeout; `endpoints` are SPARQL endpoints that are asked, all of them, for every lookup.
    #[must_use]
    pub const fn new(
        http: reqwest::Client,
        endpoints: Vec<Url>,
        max_response_bytes: usize,
    ) -> Self {
        Self {
            http,
            endpoints,
            max_response_bytes,
        }
    }

    /// One query answers both questions: does the dataset have any triples, and what is it
    /// called. A row comes back if it has any; `?title` is bound only when a title is found.
    fn query(iri: &DatasetIri) -> String {
        let iri = iri.as_str();
        format!(
            "SELECT ?title WHERE {{ <{iri}> ?p ?o . \
             OPTIONAL {{ VALUES ?tp {{ <{DCT_TITLE}> <{RDFS_LABEL}> <{SKOS_PREF_LABEL}> }} \
             <{iri}> ?tp ?title . FILTER(isLiteral(?title)) }} }} LIMIT 1"
        )
    }

    async fn ask(
        http: reqwest::Client,
        endpoint: Url,
        query: String,
        max_response_bytes: usize,
    ) -> Answer {
        let mut url = endpoint;
        url.query_pairs_mut().append_pair("query", &query);
        let Ok(mut response) = http
            .get(url)
            .header(reqwest::header::ACCEPT, SPARQL_RESULTS_JSON)
            .send()
            .await
        else {
            return Answer::Failed;
        };
        if !response.status().is_success() {
            return Answer::Failed;
        }
        let mut body = Vec::new();
        while let Ok(Some(chunk)) = response.chunk().await {
            if body.len() + chunk.len() > max_response_bytes {
                return Answer::Failed;
            }
            body.extend_from_slice(&chunk);
        }
        let Ok(parsed) = serde_json::from_slice::<SparqlResults>(&body) else {
            return Answer::Failed;
        };
        parsed
            .results
            .bindings
            .into_iter()
            .next()
            .map_or(Answer::NotKnown, |binding| {
                Answer::Found(binding.title.map(|term| term.value))
            })
    }
}

impl DatasetCatalog for MetadataPointSparqlCatalog {
    fn resolve<'a>(
        &'a self,
        iri: &'a DatasetIri,
    ) -> BoxFuture<'a, Result<Option<DatasetSummary>, CatalogError>> {
        Box::pin(async move {
            let query = Self::query(iri);
            let mut asking = JoinSet::new();
            for (index, endpoint) in self.endpoints.iter().enumerate() {
                let (http, endpoint, query) = (self.http.clone(), endpoint.clone(), query.clone());
                let limit = self.max_response_bytes;
                asking.spawn(async move { (index, Self::ask(http, endpoint, query, limit).await) });
            }
            let mut answers = Vec::new();
            while let Some(joined) = asking.join_next().await {
                answers.push(joined.unwrap_or((usize::MAX, Answer::Failed)));
            }
            // The endpoint listed first wins when several know the dataset, so the title a
            // request keeps doesn't depend on which one happened to answer fastest.
            answers.sort_by_key(|(index, _)| *index);

            let mut any_answered = false;
            for (_, answer) in answers {
                match answer {
                    Answer::Found(title) => {
                        return Ok(Some(DatasetSummary {
                            identifier: iri.as_str().to_owned(),
                            title,
                        }));
                    }
                    Answer::NotKnown => any_answered = true,
                    Answer::Failed => {}
                }
            }
            if any_answered {
                Ok(None)
            } else {
                Err(CatalogError::Unavailable)
            }
        })
    }
}
