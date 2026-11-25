//! Checking a draft, and creating it in Jira as the Product Owner.
//!
//! A ticket is created only when everything that makes it right is known: the draft is complete
//! (no `TBC` left), its type exists in the product's Jira project, an epic the person chose is
//! open in that project, and the person has a Jira account to be the reporter. Any of them
//! missing blocks creation. There is no fallback to the service account, because a ticket that
//! says someone else reported it is the wrong ticket.
//!
//! `POST /tickets/preview` runs the same checks as `POST /tickets` and creates nothing, so the
//! client can show what is still missing before the person presses create. Creating takes a key
//! the client generates per attempt: a repeated request (a double click, a retry after a timeout)
//! returns the ticket the first one made instead of making a second.

use std::{collections::HashMap, sync::Arc, sync::Mutex as StdMutex};

use auth_core::Principal;
use axum::{Json, extract::State};
use serde::{Deserialize, Serialize};
use tokio::sync::OnceCell;
use utoipa::ToSchema;

use crate::{
    AppState,
    access::require_product_owner,
    adf,
    draft::Draft,
    epics::EpicView,
    error::{ApiErrorBody, AppError},
    jira::{Account, NewIssue},
    products::Product,
};

/// Tickets made through PO Box carry this label, so they can be found in Jira.
const PO_BOX_LABEL: &str = "po-box";
const MAX_IDEMPOTENCY_KEY_CHARS: usize = 100;
/// Created tickets remembered for repeated requests. A restart forgets them; so does reaching
/// this, which only costs a duplicate being possible again, never a lost ticket.
const MAX_REMEMBERED: usize = 1_000;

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
            cells.clear();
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
    pub project_key: String,
    /// The Jira issue type the ticket will have.
    pub issue_type: Option<String>,
    /// The Jira name of the person the ticket will be reported by.
    pub reporter: Option<String>,
    pub epic: Option<EpicView>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateRequest {
    pub product_id: String,
    pub draft: Draft,
    pub epic_key: Option<String>,
    /// A fresh random value per attempt to create this ticket; a repeat returns the same ticket.
    pub idempotency_key: String,
}

struct Checked {
    draft: Draft,
    project_key: String,
    issue_type: Option<String>,
    account: Option<Account>,
    epic: Option<EpicView>,
    problems: Vec<String>,
}

async fn check(
    state: &AppState,
    principal: &Principal,
    product: &Product,
    draft: Draft,
    epic_key: Option<&str>,
) -> Result<Checked, AppError> {
    let draft = draft.normalized();
    let mut problems = draft.problems(product);
    let issue_type = product
        .jira
        .issue_types
        .for_type(draft.ticket_type)
        .map(str::to_owned);

    let epic = match epic_key.map(str::trim).filter(|key| !key.is_empty()) {
        None => {
            problems.push("Choose the epic this ticket belongs under".to_owned());
            None
        }
        Some(key) => {
            let epics = state.epics.get(&product.jira.project_key).await?;
            let found = epics
                .iter()
                .find(|epic| epic.key == key)
                .map(EpicView::from);
            if found.is_none() {
                problems.push(format!(
                    "{key} is not an open epic of {}: choose another",
                    product.jira.project_key
                ));
            }
            found
        }
    };

    let account = match principal.email.as_deref() {
        None => {
            problems.push(
                "Your sign-in has no email address, so your Jira account cannot be found"
                    .to_owned(),
            );
            None
        }
        Some(email) => {
            let account = state.jira.find_account(email).await?;
            if account.is_none() {
                problems.push(
                    "No Jira account matches your email address, so the ticket cannot be created as you. Ask an administrator to check that your Jira email matches your Health-RI sign-in".to_owned(),
                );
            }
            account
        }
    };

    Ok(Checked {
        draft,
        project_key: product.jira.project_key.clone(),
        issue_type,
        account,
        epic,
        problems,
    })
}

/// `POST /api/tickets/preview`: what creating this draft would do, without doing it.
///
/// # Errors
///
/// 403 without the Product Owner role, 404 for an unknown product, 502 when Jira is unavailable.
/// A draft that is not ready is not an error: it comes back with `ready: false` and its problems.
#[utoipa::path(
    post,
    path = "/tickets/preview",
    operation_id = "preview_ticket",
    request_body = PreviewRequest,
    responses(
        (status = axum::http::StatusCode::OK, body = TicketPreview),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::BAD_GATEWAY, body = ApiErrorBody),
    )
)]
pub async fn preview_ticket(
    State(state): State<AppState>,
    principal: Principal,
    Json(request): Json<PreviewRequest>,
) -> Result<Json<TicketPreview>, AppError> {
    require_product_owner(&principal)?;
    let product = state
        .products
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
        ready: checked.problems.is_empty(),
        problems: checked.problems,
        project_key: checked.project_key,
        issue_type: checked.issue_type,
        reporter: checked.account.map(|account| account.display_name),
        epic: checked.epic,
    }))
}

/// `POST /api/tickets`: creates the ticket in Jira, reported by the person asking.
///
/// # Errors
///
/// 403 without the Product Owner role, 404 for an unknown product, 422 when the ticket is not
/// ready (the message lists why) or Jira refuses it, 502 when Jira is unavailable.
#[utoipa::path(
    post,
    path = "/tickets",
    operation_id = "create_ticket",
    request_body = CreateRequest,
    responses(
        (status = axum::http::StatusCode::OK, body = CreatedTicket),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ApiErrorBody),
        (status = axum::http::StatusCode::BAD_GATEWAY, body = ApiErrorBody),
    )
)]
pub async fn create_ticket(
    State(state): State<AppState>,
    principal: Principal,
    Json(request): Json<CreateRequest>,
) -> Result<Json<CreatedTicket>, AppError> {
    require_product_owner(&principal)?;
    let product = state
        .products
        .get(&request.product_id)
        .ok_or(AppError::UnknownProduct)?;
    let key = request.idempotency_key.trim();
    if key.is_empty() || key.chars().count() > MAX_IDEMPOTENCY_KEY_CHARS {
        return Err(AppError::InvalidRequest(
            "idempotency_key must be between 1 and 100 characters".to_owned(),
        ));
    }

    // Concurrent requests with the same key wait on one cell: the first creates, the rest read.
    let cell = state.created.cell(&principal.subject, key);
    let created = cell
        .get_or_try_init(|| async {
            let checked = check(
                &state,
                &principal,
                product,
                request.draft,
                request.epic_key.as_deref(),
            )
            .await?;
            let (Some(issue_type), Some(account), Some(epic)) = (
                checked.issue_type.as_deref(),
                checked.account.as_ref(),
                checked.epic.as_ref(),
            ) else {
                return Err(AppError::InvalidRequest(checked.problems.join("; ")));
            };
            if !checked.problems.is_empty() {
                return Err(AppError::InvalidRequest(checked.problems.join("; ")));
            }
            let issue_key = state
                .jira
                .create_issue(&NewIssue {
                    project_key: &checked.project_key,
                    issue_type,
                    summary: &checked.draft.title,
                    description: adf::description(&checked.draft),
                    reporter_account_id: &account.account_id,
                    epic_key: &epic.key,
                    labels: &[PO_BOX_LABEL],
                })
                .await?;
            // Only the key is logged: the ticket's content and the person's identity are not.
            tracing::info!(issue = %issue_key, "ticket created");
            Ok::<_, AppError>(CreatedTicket {
                url: state.jira.browse_url(&issue_key),
                key: issue_key,
            })
        })
        .await?;
    Ok(Json(created.clone()))
}
