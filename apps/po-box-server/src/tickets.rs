//! Checking a draft, and creating it in Jira as the Product Owner.
//!
//! A ticket is created only when everything that makes it right is known: the draft is complete
//! (no `TBC` left), its type exists in the product's Jira project, an epic the person chose is
//! open in that project, and the person has signed in to Atlassian, so the ticket is theirs. Any of them
//! missing blocks creation. The ticket is created with the person's own Atlassian token, so they
//! are its reporter; there is no shared account to fall back to.
//!
//! `POST /tickets/preview` runs the same checks as `POST /tickets` and creates nothing, so the
//! client can show what is still missing before the person presses create. Creating takes a key
//! the client generates per attempt: a repeated request (a double click, a retry after a timeout)
//! returns the ticket the first one made instead of making a second. The ticket log remembers
//! the key across a restart, and records who made the ticket, when, and the tokens it took.

use std::{collections::HashMap, sync::Arc, sync::Mutex as StdMutex};

use auth_core::Principal;
use axum::{Json, extract::State};
use serde::{Deserialize, Serialize};
use tokio::sync::OnceCell;
use utoipa::ToSchema;

use crate::{
    AppState, adf, clock,
    draft::Draft,
    epics::EpicView,
    error::{ApiErrorBody, AppError},
    jira::{NewIssue, StoryPointsField},
    products::Product,
    ticket_log::LoggedTicket,
    token_usage::TokenUsage,
};

/// Tickets made through PO Box carry this label, so they can be found in Jira.
const PO_BOX_LABEL: &str = "po-box";
/// Added when the person flagged the draft as to be refined. It is a label of the Implementation
/// Team's Jira, so its spelling is theirs.
const TO_BE_REFINED_LABEL: &str = "ToBeRefined";
const MAX_IDEMPOTENCY_KEY_CHARS: usize = 100;
/// Created tickets remembered in memory for requests with one key arriving together. The ticket log
/// is what remembers a ticket across a restart or once this is full, so reaching this forgets the
/// tickets already made and costs nothing unless the log could not be written for that ticket.
/// Attempts still in flight are never forgotten.
const MAX_REMEMBERED: usize = 1_000;

/// The labels the Jira issue gets: always [`PO_BOX_LABEL`], and [`TO_BE_REFINED_LABEL`] when the
/// person flagged the draft.
fn labels_for(draft: &Draft) -> Vec<&'static str> {
    let mut labels = vec![PO_BOX_LABEL];
    if draft.to_be_refined {
        labels.push(TO_BE_REFINED_LABEL);
    }
    labels
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct CreatedTicket {
    /// The Jira key, e.g. `IMPL-123`.
    pub key: String,
    /// Where to open it in Jira.
    pub url: String,
}

/// Who asked, and with which idempotency key.
type AttemptId = (String, String);

/// The tickets created in this process, by who asked and with which key.
#[derive(Debug, Default)]
pub struct CreatedStore {
    cells: StdMutex<HashMap<AttemptId, Arc<OnceCell<CreatedTicket>>>>,
}

impl CreatedStore {
    fn cell(&self, subject: &str, key: &str) -> Arc<OnceCell<CreatedTicket>> {
        let mut cells = self
            .cells
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if cells.len() >= MAX_REMEMBERED {
            // Only attempts that made their ticket are given up (the log remembers those). A cell
            // that is still empty belongs to a ticket being made right now: losing it would let a
            // repeat of that request make a second one. If every cell is such an attempt, the map
            // simply grows past the limit by the requests in flight, which is bounded.
            cells.retain(|_, cell| !cell.initialized());
        }
        Arc::clone(
            cells
                .entry((subject.to_owned(), key.to_owned()))
                .or_default(),
        )
    }
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct PreviewRequest {
    pub product_id: String,
    pub draft: Draft,
    /// The epic the person chose or accepted, by key.
    pub epic_key: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TicketPreview {
    /// Whether creating it now would go through.
    pub ready: bool,
    /// Everything that would stop it, each in words a person can act on.
    pub problems: Vec<String>,
    /// The Jira project (board) the ticket will be created in: its epic's. Empty until an epic is
    /// chosen, unless the product has only one.
    pub project_key: Option<String>,
    /// The Jira issue type the ticket will have: Jira's own name for its type.
    pub issue_type: String,
    /// The Jira name of the person the ticket will be reported by.
    pub reporter: Option<String>,
    pub epic: Option<EpicView>,
    /// The labels the Jira issue will carry, so the client shows them without knowing which ones
    /// exist.
    pub labels: Vec<String>,
    /// The story points the issue will carry: set for a story that has some.
    pub story_points: Option<u32>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateRequest {
    pub product_id: String,
    pub draft: Draft,
    pub epic_key: Option<String>,
    /// A fresh random value per attempt to create this ticket; a repeat returns the same ticket.
    pub idempotency_key: String,
    /// The tokens the conversation that produced this draft used, as the browser added them up.
    /// Only logged, never acted on; left out when the browser has none.
    #[serde(default)]
    pub usage: Option<TokenUsage>,
}

/// Where a ticket goes: under an epic, in the Jira project that epic belongs to. Held together
/// so that an epic without a project (or the other way round) cannot be represented.
struct Placement {
    epic: EpicView,
    project_key: String,
}

struct Checked {
    draft: Draft,
    /// Set once an open epic of the product is chosen.
    placement: Option<Placement>,
    /// The product's only Jira project, when it has no choice to make; shown before an epic is
    /// chosen.
    sole_project_key: Option<String>,
    /// Jira's name for the ticket's type, the same in every Jira project.
    issue_type: &'static str,
    /// The name the person is signed in to Atlassian as: who the ticket will be reported by.
    reporter: String,
    problems: Vec<String>,
}

async fn check(
    state: &AppState,
    principal: &Principal,
    product: &Product,
    draft: Draft,
    epic_key: Option<&str>,
) -> Result<Checked, AppError> {
    // Nothing else is worth checking before the person has signed in to Atlassian.
    let reporter = state
        .connections
        .name(&principal.subject)
        .await
        .ok_or(AppError::JiraNotConnected)?;
    let draft = draft.normalized();
    let mut problems = draft.problems(product);
    problems.extend(draft.points_problems(&state.difficulty));
    let epic = match epic_key.map(str::trim).filter(|key| !key.is_empty()) {
        None => {
            problems.push("Choose the epic this ticket belongs under".to_owned());
            None
        }
        Some(key) => {
            let epics = state
                .open_product_epics(&principal.subject, product)
                .await?;
            let found = epics
                .iter()
                .find(|epic| epic.key == key)
                .map(EpicView::from);
            if found.is_none() {
                problems.push(format!(
                    "{key} is not an open epic of {}: choose another",
                    product.boards_label()
                ));
            }
            found
        }
    };

    // The epic decides which of the product's Jira projects the ticket goes to: epics are only
    // read from the product's own projects, so its project is always one of them.
    let placement = epic.map(|epic| Placement {
        project_key: epic.project_key.clone(),
        epic,
    });

    Ok(Checked {
        placement,
        sole_project_key: product
            .sole_jira_project()
            .map(|target| target.project_key.clone()),
        issue_type: draft.ticket_type.jira_issue_type(),
        draft,
        reporter,
        problems,
    })
}

/// `POST /api/tickets/preview`: what creating this draft would do, without doing it.
///
/// # Errors
///
/// 401 without a session, 404 for an unknown product, 502 when Jira is unavailable.
/// A draft that is not ready is not an error: it comes back with `ready: false` and its problems.
#[utoipa::path(
    post,
    path = "/tickets/preview",
    operation_id = "preview_ticket",
    request_body = PreviewRequest,
    responses(
        (status = axum::http::StatusCode::OK, body = TicketPreview),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::BAD_GATEWAY, body = ApiErrorBody),
    )
)]
pub async fn preview_ticket(
    State(state): State<AppState>,
    principal: Principal,
    Json(request): Json<PreviewRequest>,
) -> Result<Json<TicketPreview>, AppError> {
    let catalog = state.products.snapshot();
    let product = catalog
        .get(&request.product_id)
        .ok_or(AppError::UnknownProduct)?;
    let checked = check(
        &state,
        &principal,
        product,
        request.draft,
        request.epic_key.as_deref(),
    )
    .await?;
    Ok(Json(TicketPreview {
        labels: labels_for(&checked.draft)
            .into_iter()
            .map(str::to_owned)
            .collect(),
        story_points: checked
            .draft
            .story_points
            .as_ref()
            .map(|points| points.value),
        ready: checked.problems.is_empty(),
        problems: checked.problems,
        project_key: checked
            .placement
            .as_ref()
            .map(|placement| placement.project_key.clone())
            .or(checked.sole_project_key),
        issue_type: checked.issue_type.to_owned(),
        reporter: Some(checked.reporter),
        epic: checked.placement.map(|placement| placement.epic),
    }))
}

/// The ticket already made under this key, from before a restart: a repeat gets it back. When the
/// log cannot be read nothing is created, as the ticket may exist already.
async fn earlier_ticket(
    state: &AppState,
    subject: &str,
    key: &str,
) -> Result<Option<LoggedTicket>, AppError> {
    state.ticket_log.find(subject, key).await.map_err(|error| {
        tracing::error!(%error, "the ticket log could not be read");
        AppError::TicketLogNotRead
    })
}

/// Makes the ticket for one create request, or returns the one an earlier request with the same
/// key made: the log knows it from before a restart, the cell from this run.
///
/// Run by [`create_ticket`] as a task of its own, so that a request that is dropped (the client's
/// connection went away) cannot stop it between Jira making the ticket and the ticket being
/// remembered, which would let the retry make a second one.
async fn create_once(
    state: AppState,
    principal: Principal,
    request: CreateRequest,
) -> Result<CreatedTicket, AppError> {
    let catalog = state.products.snapshot();
    let product = catalog
        .get(&request.product_id)
        .ok_or(AppError::UnknownProduct)?;
    let key = request.idempotency_key.trim();
    if key.is_empty() || key.chars().count() > MAX_IDEMPOTENCY_KEY_CHARS {
        return Err(AppError::InvalidRequest(
            "idempotency_key must be between 1 and 100 characters".to_owned(),
        ));
    }

    if request.usage.is_some_and(|usage| !usage.is_plausible()) {
        return Err(AppError::InvalidRequest(
            "usage holds a token count that is too large".to_owned(),
        ));
    }

    // Concurrent requests with the same key wait on one cell: the first creates, the rest read.
    let cell = state.created.cell(&principal.subject, key);
    let created = cell
        .get_or_try_init(|| async {
            if let Some(earlier) = earlier_ticket(&state, &principal.subject, key).await? {
                return Ok(CreatedTicket {
                    url: state.jira.browse_url(&earlier.jira_key),
                    key: earlier.jira_key,
                });
            }
            let checked = check(
                &state,
                &principal,
                product,
                request.draft,
                request.epic_key.as_deref(),
            )
            .await?;
            let Checked {
                draft,
                placement,
                issue_type,
                problems,
                ..
            } = checked;
            // A ticket without a placement always has a problem saying so (the epic is missing or
            // not open), so the message is never empty.
            let Some(placement) = placement.filter(|_| problems.is_empty()) else {
                return Err(AppError::InvalidRequest(problems.join("; ")));
            };
            let session = state.jira_session(&principal.subject).await?;
            // Built from the draft on every attempt, from constants, so a retry after a failed
            // attempt carries each label exactly once.
            let labels = labels_for(&draft);
            // The issue is created with the person's own token, so they are its reporter.
            let issue_key = match state
                .jira
                .create_issue(
                    &session,
                    &NewIssue {
                        project_key: &placement.project_key,
                        issue_type,
                        summary: &draft.title,
                        description: adf::description(&draft),
                        epic_key: &placement.epic.key,
                        labels: &labels,
                        // `normalized` left points on a story only.
                        story_points: draft.story_points.as_ref().map(|points| StoryPointsField {
                            field_id: &state.story_points_field,
                            points: points.value,
                        }),
                    },
                )
                .await
            {
                Ok(key) => key,
                Err(error) => return Err(state.jira_failed(&principal.subject, error).await),
            };
            // Only the key is logged: the ticket's content and the person's identity are not.
            tracing::info!(issue = %issue_key, "ticket created");
            // The ticket exists in Jira whatever happens to its log entry, so a failure to write
            // it is reported to the operator and not to the person, who would only retry and make
            // a second ticket.
            let logged = state
                .ticket_log
                .record(LoggedTicket {
                    at: clock::now(),
                    account_id: principal.subject.clone(),
                    idempotency_key: key.to_owned(),
                    product_id: product.id.clone(),
                    project_key: placement.project_key.clone(),
                    issue_type: issue_type.to_owned(),
                    jira_key: issue_key.clone(),
                    usage: request.usage,
                })
                .await;
            if let Err(error) = logged {
                tracing::error!(issue = %issue_key, %error, "the created ticket could not be logged");
            }
            Ok::<_, AppError>(CreatedTicket {
                url: state.jira.browse_url(&issue_key),
                key: issue_key,
            })
        })
        .await?;
    Ok(created.clone())
}

/// `POST /api/tickets`: creates the ticket in Jira, reported by the person asking.
///
/// # Errors
///
/// 401 without a session, 404 for an unknown product, 422 when the ticket is not
/// ready (the message lists why) or Jira refuses it, 500 when the log of created tickets cannot be
/// read (nothing is created then), 502 when Jira is unavailable.
#[utoipa::path(
    post,
    path = "/tickets",
    operation_id = "create_ticket",
    request_body = CreateRequest,
    responses(
        (status = axum::http::StatusCode::OK, body = CreatedTicket),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ApiErrorBody),
        (status = axum::http::StatusCode::INTERNAL_SERVER_ERROR, body = ApiErrorBody),
        (status = axum::http::StatusCode::BAD_GATEWAY, body = ApiErrorBody),
    )
)]
pub async fn create_ticket(
    State(state): State<AppState>,
    principal: Principal,
    Json(request): Json<CreateRequest>,
) -> Result<Json<CreatedTicket>, AppError> {
    // A spawned task is not dropped with its request. Its answer is lost if the client has gone,
    // but the ticket is then remembered all the same, so the retry gets that ticket back.
    tokio::spawn(create_once(state, principal, request))
        .await
        .unwrap_or_else(|error| {
            tracing::error!(%error, "creating a ticket did not run to its end");
            Err(AppError::JiraUnavailable)
        })
        .map(Json)
}

#[cfg(test)]
// A failed `unwrap` in a test is the test failing, which is the point.
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn ticket() -> CreatedTicket {
        CreatedTicket {
            key: "IMPL-1".to_owned(),
            url: "https://jira.example/browse/IMPL-1".to_owned(),
        }
    }

    #[test]
    fn the_same_attempt_gets_the_same_cell() {
        let store = CreatedStore::default();

        assert!(Arc::ptr_eq(
            &store.cell("acc-1", "key"),
            &store.cell("acc-1", "key")
        ));
        assert!(!Arc::ptr_eq(
            &store.cell("acc-1", "key"),
            &store.cell("acc-2", "key")
        ));
    }

    #[test]
    fn a_full_store_forgets_made_tickets_but_never_an_attempt_still_being_made() {
        let store = CreatedStore::default();
        // The attempt in flight: its cell exists, and nothing has been created yet.
        let in_flight = store.cell("acc-1", "in-flight");
        for index in 0..MAX_REMEMBERED {
            store
                .cell("acc-1", &format!("done-{index}"))
                .set(ticket())
                .unwrap();
        }

        // The store is full, so this asks for room.
        let _newcomer = store.cell("acc-1", "newcomer");

        // A repeat of the attempt in flight must find the same cell, or both would create a ticket.
        assert!(Arc::ptr_eq(&in_flight, &store.cell("acc-1", "in-flight")));
        // The tickets already made were the ones given up.
        assert!(store.cell("acc-1", "done-0").get().is_none());
    }

    #[test]
    fn a_store_full_of_attempts_in_flight_still_answers_and_is_not_cleared() {
        let store = CreatedStore::default();
        let first = store.cell("acc-1", "first");
        for index in 0..MAX_REMEMBERED {
            store.cell("acc-1", &format!("pending-{index}"));
        }

        let _newcomer = store.cell("acc-1", "newcomer");

        assert!(Arc::ptr_eq(&first, &store.cell("acc-1", "first")));
    }
}
