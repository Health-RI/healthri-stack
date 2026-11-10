//! A client for the slice of the National Dispatcher API this service uses: submitting a
//! dataset create, update or delete, and following one submission to its final result.
//!
//! The Dispatcher answers a submission with a `databaseId` only. The outcome, and the NCP's
//! `objectId` with it, arrives later and takes two lookups to find (see [`Dispatcher::poll`]).
//! Everything about that protocol lives here; the caller sees [`Submitted`] and [`Verification`].
//!
//! Nothing this module returns or logs carries a URL, a request body or a response body: the
//! body is a dataset description naming people, and a `BusinessError`'s `errorDetails` (the ITB
//! validation report) quotes its values. Only error codes and descriptions are kept.

use std::time::Duration;

use reqwest::StatusCode;
use reqwest::header::{CONTENT_TYPE, HeaderValue};
use serde::Deserialize;
use url::Url;

/// The header the Dispatcher's `ApiKeyAuth` security scheme names.
const API_KEY_HEADER: &str = "X-API-Key";
/// The media type the datasets are sent in.
const TURTLE: &str = "text/turtle";
/// Every Dispatcher path starts with this segment.
const ROOT: &str = "national-dispatcher";
const DATASETS: &str = "datasets";
const TRACK_BY_DATABASE_ID: [&str; 2] = ["trackOutgoingMessage", "byDbId"];
const INCOMING_VERIFICATIONS: &str = "incomingVerifications";
/// A `domibusMessageId` is the `correlationId` of its verification reports plus this suffix.
const DOMIBUS_SUFFIX: &str = "@domibus.eu";

/// Verification report statuses. Only [`REPORT_SUCCESS`] and the two failures are final; any
/// other (`DELIVERED`, say) means the message is still on its way.
const REPORT_SUCCESS: &str = "SUCCESS";
const REPORT_FAILED: &str = "FAILED";
const REPORT_DISPATCHER_ERROR: &str = "DISPATCHER_ERROR";

/// Why a Dispatcher call failed. Never carries a URL or a body (see the module docs).
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("the request to the Dispatcher could not be completed")]
    Transport(#[source] reqwest::Error),
    #[error("the Dispatcher answered {0}")]
    Status(StatusCode),
    #[error("the Dispatcher sent a response this client could not read")]
    Decode(#[source] reqwest::Error),
    #[error("the Dispatcher's response has no databaseId")]
    MissingDatabaseId,
}

impl Error {
    /// Whether the Dispatcher clearly refused the submission (a `4xx`), as opposed to a failure
    /// that leaves open whether it was accepted (no answer, a `5xx`, an unreadable answer).
    #[must_use]
    pub fn is_rejection(&self) -> bool {
        matches!(self, Self::Status(status) if status.is_client_error())
    }

    /// Whether the request certainly never reached the Dispatcher (no connection could be
    /// made), so sending it again can't duplicate anything.
    #[must_use]
    pub fn was_not_sent(&self) -> bool {
        matches!(self, Self::Transport(error) if error.is_connect())
    }
}

/// A submission the Dispatcher accepted, to be followed up with [`Dispatcher::poll`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Submitted {
    pub database_id: String,
}

/// Where a submission stands.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verification {
    /// No final report yet.
    Pending,
    /// The NCP applied it. `object_id` is the NCP's id for the dataset, when the report has one.
    Succeeded {
        object_id: Option<String>,
        correlation_id: String,
    },
    /// The NCP refused it.
    Failed {
        correlation_id: String,
        error_code: Option<String>,
        error_description: Option<String>,
    },
}

/// The client. Cheap to clone.
#[derive(Debug, Clone)]
pub struct Dispatcher {
    http: reqwest::Client,
    base_url: Url,
    api_key: HeaderValue,
}

impl Dispatcher {
    /// A client for the Dispatcher at `base_url` (the host the `/national-dispatcher/...` paths
    /// hang off), authenticating with `api_key`.
    ///
    /// # Errors
    ///
    /// Fails if `base_url` can't have a path, `api_key` isn't a valid header value, or the HTTP
    /// client can't be built.
    pub fn new(base_url: Url, api_key: &str, timeout: Duration) -> anyhow::Result<Self> {
        anyhow::ensure!(
            !base_url.cannot_be_a_base(),
            "the Dispatcher base URL must be an http(s) URL"
        );
        let mut api_key = HeaderValue::from_str(api_key)
            .map_err(|_| anyhow::anyhow!("the Dispatcher API key is not a valid header value"))?;
        api_key.set_sensitive(true);
        let http = reqwest::Client::builder().timeout(timeout).build()?;
        Ok(Self {
            http,
            base_url,
            api_key,
        })
    }

    /// Submits a new dataset.
    ///
    /// # Errors
    ///
    /// See [`Error::is_rejection`] for telling a refusal from an unclear outcome.
    pub async fn create(&self, turtle: String) -> Result<Submitted, Error> {
        let url = self.url(&[DATASETS]);
        let response = self
            .send(
                self.http
                    .post(url)
                    .header(CONTENT_TYPE, TURTLE)
                    .body(turtle),
            )
            .await?;
        Self::submitted(response).await
    }

    /// Submits a new version of the dataset the NCP knows as `object_id`.
    ///
    /// # Errors
    ///
    /// See [`Error::is_rejection`].
    pub async fn update(&self, object_id: &str, turtle: String) -> Result<Submitted, Error> {
        let url = self.url(&[DATASETS, object_id]);
        let response = self
            .send(self.http.put(url).header(CONTENT_TYPE, TURTLE).body(turtle))
            .await?;
        Self::submitted(response).await
    }

    /// Asks the NCP to delete the dataset it knows as `object_id`.
    ///
    /// The Dispatcher's API documents no body for this response. When there is one with a
    /// `databaseId`, the delete can be followed like any other submission; otherwise `None`, and
    /// the `200` is all there is to go on.
    ///
    /// # Errors
    ///
    /// See [`Error::is_rejection`].
    pub async fn delete(&self, object_id: &str) -> Result<Option<Submitted>, Error> {
        let url = self.url(&[DATASETS, object_id]);
        let response = self.send(self.http.delete(url)).await?;
        // Anything that isn't a JSON object with a databaseId is the documented empty answer.
        Ok(response
            .json::<SubmissionResponse>()
            .await
            .ok()
            .and_then(|response| response.database_id)
            .map(|database_id| Submitted { database_id }))
    }

    /// Follows the submission `database_id` to its outcome, as far as it has got.
    ///
    /// Looks up the submission's eDelivery messages, then each message's verification reports.
    /// A `404` or an empty list at either step only means "not yet".
    ///
    /// # Errors
    ///
    /// Fails if either lookup fails for another reason.
    pub async fn poll(&self, database_id: &str) -> Result<Verification, Error> {
        let mut segments = TRACK_BY_DATABASE_ID.to_vec();
        segments.push(database_id);
        let Some(message) = self
            .get_optional::<OutgoingMessage>(self.url(&segments))
            .await?
        else {
            return Ok(Verification::Pending);
        };

        let mut failure = None;
        for message_id in message.domibus_message_id.unwrap_or_default() {
            let correlation_id = correlation_id(&message_id).to_owned();
            let reports = self
                .get_optional::<Vec<Report>>(self.url(&[INCOMING_VERIFICATIONS, &correlation_id]))
                .await?
                .unwrap_or_default();
            match outcome(reports, &correlation_id) {
                // One delivery that succeeded is the outcome, even if a retry of it failed.
                success @ Verification::Succeeded { .. } => return Ok(success),
                failed @ Verification::Failed { .. } => failure = Some(failed),
                Verification::Pending => {}
            }
        }
        Ok(failure.unwrap_or(Verification::Pending))
    }

    fn url(&self, segments: &[&str]) -> Url {
        let mut url = self.base_url.clone();
        // `new` checked the URL can have a path, so this branch is always taken.
        if let Ok(mut path) = url.path_segments_mut() {
            path.pop_if_empty().push(ROOT).extend(segments);
        }
        url
    }

    /// Sends a request with the API key; any non-success status is an [`Error::Status`].
    async fn send(&self, request: reqwest::RequestBuilder) -> Result<reqwest::Response, Error> {
        let response = request
            .header(API_KEY_HEADER, self.api_key.clone())
            .send()
            .await
            .map_err(|error| Error::Transport(error.without_url()))?;
        if !response.status().is_success() {
            return Err(Error::Status(response.status()));
        }
        Ok(response)
    }

    async fn submitted(response: reqwest::Response) -> Result<Submitted, Error> {
        let body: SubmissionResponse = response.json().await.map_err(decode)?;
        body.database_id
            .map(|database_id| Submitted { database_id })
            .ok_or(Error::MissingDatabaseId)
    }

    /// A GET whose `404` means "nothing yet" rather than an error.
    async fn get_optional<T: for<'de> Deserialize<'de>>(
        &self,
        url: Url,
    ) -> Result<Option<T>, Error> {
        let response = self
            .http
            .get(url)
            .header(API_KEY_HEADER, self.api_key.clone())
            .send()
            .await
            .map_err(|error| Error::Transport(error.without_url()))?;
        match response.status() {
            StatusCode::NOT_FOUND => Ok(None),
            status if status.is_success() => response.json().await.map(Some).map_err(decode),
            status => Err(Error::Status(status)),
        }
    }
}

fn decode(error: reqwest::Error) -> Error {
    Error::Decode(error.without_url())
}

/// The correlation id a `domibusMessageId`'s verification reports are filed under.
fn correlation_id(domibus_message_id: &str) -> &str {
    domibus_message_id
        .strip_suffix(DOMIBUS_SUFFIX)
        .unwrap_or(domibus_message_id)
}

/// The final outcome among one message's reports, if there is one. A success wins over a
/// failure.
fn outcome(reports: Vec<Report>, correlation_id: &str) -> Verification {
    let mut failure = None;
    for report in reports {
        match report.status.as_deref() {
            Some(REPORT_SUCCESS) => {
                return Verification::Succeeded {
                    object_id: report.object_id.filter(|id| !id.is_empty()),
                    correlation_id: correlation_id.to_owned(),
                };
            }
            Some(REPORT_FAILED | REPORT_DISPATCHER_ERROR) => {
                let error = report.business_error.unwrap_or_default();
                failure = Some(Verification::Failed {
                    correlation_id: correlation_id.to_owned(),
                    error_code: error.error_code,
                    error_description: error.error_description,
                });
            }
            _ => {}
        }
    }
    failure.unwrap_or(Verification::Pending)
}

/// The create/update (and possibly delete) response. Only the field this client uses.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SubmissionResponse {
    database_id: Option<String>,
}

/// `trackOutgoingMessage`'s response. Only the field this client uses.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OutgoingMessage {
    domibus_message_id: Option<Vec<String>>,
}

/// One `verificationReport`. Only the fields this client uses; `errorDetails` is deliberately
/// not read (see the module docs).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Report {
    status: Option<String>,
    object_id: Option<String>,
    #[serde(rename = "BusinessError")]
    business_error: Option<BusinessError>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BusinessError {
    error_code: Option<String>,
    error_description: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn report(status: &str, object_id: Option<&str>, code: Option<&str>) -> Report {
        Report {
            status: Some(status.to_owned()),
            object_id: object_id.map(str::to_owned),
            business_error: code.map(|code| BusinessError {
                error_code: Some(code.to_owned()),
                error_description: None,
            }),
        }
    }

    #[test]
    fn correlation_id_strips_the_domibus_suffix() {
        assert_eq!(correlation_id("5bc1-82@domibus.eu"), "5bc1-82");
        assert_eq!(correlation_id("5bc1-82"), "5bc1-82");
    }

    #[test]
    fn delivered_alone_is_not_final() {
        let reports = vec![report("DELIVERED", None, None)];
        assert_eq!(outcome(reports, "c"), Verification::Pending);
    }

    #[test]
    fn success_carries_the_object_id_and_wins_over_a_failure() {
        let reports = vec![
            report("FAILED", None, Some("ERR_HD_0101")),
            report("SUCCESS", Some("obj-1"), None),
        ];
        assert_eq!(
            outcome(reports, "c"),
            Verification::Succeeded {
                object_id: Some("obj-1".to_owned()),
                correlation_id: "c".to_owned(),
            }
        );
    }

    #[test]
    fn an_empty_object_id_counts_as_none() {
        let reports = vec![report("SUCCESS", Some(""), None)];
        assert!(matches!(
            outcome(reports, "c"),
            Verification::Succeeded {
                object_id: None,
                ..
            }
        ));
    }

    #[test]
    fn a_dispatcher_error_is_a_failure_with_its_code() {
        let reports = vec![report("DISPATCHER_ERROR", None, Some("ERR_HD_0500"))];
        assert_eq!(
            outcome(reports, "c"),
            Verification::Failed {
                correlation_id: "c".to_owned(),
                error_code: Some("ERR_HD_0500".to_owned()),
                error_description: None,
            }
        );
    }

    #[test]
    fn only_client_errors_are_rejections() {
        assert!(Error::Status(StatusCode::BAD_REQUEST).is_rejection());
        assert!(!Error::Status(StatusCode::BAD_GATEWAY).is_rejection());
        assert!(!Error::MissingDatabaseId.is_rejection());
        assert!(!Error::MissingDatabaseId.was_not_sent());
    }
}
