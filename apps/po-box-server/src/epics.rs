//! A product's epics: a paged, searchable list for the person to choose from, and a suggestion
//! the assistant makes for one draft.
//!
//! Every ticket goes under an epic. The list is Jira's open epics of each of the product's
//! projects (boards), cached briefly in memory per project (a project has tens of them and they
//! change slowly) and paged here, so a request is one cheap slice however many there are. A
//! suggestion is only ever a suggestion: the client shows it and the person confirms, and the key
//! the model names is checked against the list before it is returned.

use std::{
    collections::HashMap,
    fmt::Write as _,
    sync::Arc,
    time::{Duration, Instant},
};

use atlassian_oauth::Session;
use auth_core::Principal;
use axum::{
    Json,
    extract::{Path, Query, State},
};
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;
use utoipa::{IntoParams, ToSchema};

use crate::{
    AppState,
    anthropic::{Message, Role},
    draft::Draft,
    error::{ApiErrorBody, AppError},
    jira::{Epic, JiraClient, JiraError},
    pii,
    prompt::{EPIC_SYSTEM_PROMPT, epic_schema},
    templates::template_for,
    token_usage::TokenUsage,
};

const EPIC_CACHE_TTL: Duration = Duration::from_secs(60);
pub const DEFAULT_PAGE_SIZE: u32 = 20;
pub const MAX_PAGE_SIZE: u32 = 50;
const MAX_QUERY_CHARS: usize = 100;
/// How many epics are shown to the model when it chooses one.
const MAX_EPICS_IN_PROMPT: usize = 200;

/// When a project's epics were fetched, and what came back.
type CachedEpics = (Instant, Arc<Vec<Epic>>);

/// Whose epics, and of which project: what a person may see is their own.
type EpicKey = (String, String);

/// One person's epics of one project; empty until the first fetch. Its own lock, so a fetch for
/// one project never makes a fetch for another wait.
type EpicSlot = Arc<Mutex<Option<CachedEpics>>>;

/// Open epics by person and project, each fetched at most once per [`EPIC_CACHE_TTL`].
#[derive(Debug)]
pub struct EpicCache {
    jira: Arc<JiraClient>,
    slots: Mutex<HashMap<EpicKey, EpicSlot>>,
}

impl EpicCache {
    #[must_use]
    pub fn new(jira: Arc<JiraClient>) -> Self {
        Self {
            jira,
            slots: Mutex::new(HashMap::new()),
        }
    }

    /// Drops what is remembered for `subject`: after a sign-in or a log out their Jira access may
    /// be different, so what they may see is asked afresh.
    pub async fn forget(&self, subject: &str) {
        self.slots
            .lock()
            .await
            .retain(|(owner, _), _| owner != subject);
    }

    /// The open epics of a project, ordered by summary then key.
    ///
    /// # Errors
    ///
    /// [`JiraError`] when the cache is stale and Jira cannot be asked.
    // The slot's lock is held to the end on purpose (see below), so it cannot be dropped earlier.
    #[allow(clippy::significant_drop_tightening)]
    pub async fn get(
        &self,
        subject: &str,
        session: &Session,
        project_key: &str,
    ) -> Result<Arc<Vec<Epic>>, JiraError> {
        let slot = {
            let mut slots = self.slots.lock().await;
            Arc::clone(
                slots
                    .entry((subject.to_owned(), project_key.to_owned()))
                    .or_default(),
            )
        };
        // The slot's lock is held across the fetch on purpose: a second caller for the same
        // person and project waits for the first one's answer instead of asking Jira again,
        // while callers for other projects (the boards of one product are read side by side)
        // are not held up.
        let mut cached = slot.lock().await;
        if let Some((fetched, epics)) = cached.as_ref()
            && fetched.elapsed() < EPIC_CACHE_TTL
        {
            return Ok(Arc::clone(epics));
        }
        let mut epics = self.jira.open_epics(session, project_key).await?;
        epics.sort_by(|a, b| a.summary.cmp(&b.summary).then_with(|| a.key.cmp(&b.key)));
        let epics = Arc::new(epics);
        *cached = Some((Instant::now(), Arc::clone(&epics)));
        Ok(epics)
    }
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct EpicView {
    /// The Jira project (board) the epic belongs to: a ticket under it is created there.
    pub project_key: String,
    pub key: String,
    pub summary: String,
}

impl From<&Epic> for EpicView {
    fn from(epic: &Epic) -> Self {
        Self {
            project_key: epic.project_key.clone(),
            key: epic.key.clone(),
            summary: epic.summary.clone(),
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct EpicPage {
    pub items: Vec<EpicView>,
    /// How many epics match across all pages.
    pub total: usize,
    pub page: u32,
    pub page_size: u32,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct EpicQuery {
    /// Only epics whose key or summary contains this text, ignoring case.
    q: Option<String>,
    /// The page to return, counting from 1. Absent means the first.
    page: Option<u32>,
    /// How many epics a page holds, at most 50. Absent means 20.
    page_size: Option<u32>,
}

fn page_of(epics: &[Epic], query: &EpicQuery) -> Result<EpicPage, AppError> {
    let page = query.page.unwrap_or(1);
    let page_size = query.page_size.unwrap_or(DEFAULT_PAGE_SIZE);
    if page == 0 {
        return Err(AppError::InvalidRequest("page starts at 1".to_owned()));
    }
    if page_size == 0 || page_size > MAX_PAGE_SIZE {
        return Err(AppError::InvalidRequest(format!(
            "page_size must be between 1 and {MAX_PAGE_SIZE}"
        )));
    }
    let needle = query
        .q
        .as_deref()
        .map(str::trim)
        .unwrap_or_default()
        .to_lowercase();
    if needle.chars().count() > MAX_QUERY_CHARS {
        return Err(AppError::InvalidRequest("q is too long".to_owned()));
    }
    let matching: Vec<&Epic> = epics
        .iter()
        .filter(|epic| {
            needle.is_empty()
                || epic.key.to_lowercase().contains(&needle)
                || epic.summary.to_lowercase().contains(&needle)
        })
        .collect();
    let skip = usize::try_from(u64::from(page - 1) * u64::from(page_size)).unwrap_or(usize::MAX);
    Ok(EpicPage {
        total: matching.len(),
        items: matching
            .into_iter()
            .skip(skip)
            .take(page_size as usize)
            .map(EpicView::from)
            .collect(),
        page,
        page_size,
    })
}

/// `GET /api/products/{id}/epics`: a page of the product's open epics.
///
/// # Errors
///
/// 401 without a session, 404 for an unknown product, 422 for a bad page, 502 when
/// Jira is unavailable.
#[utoipa::path(
    get,
    path = "/products/{id}/epics",
    operation_id = "list_epics",
    params(("id" = String, Path, description = "The product's id"), EpicQuery),
    responses(
        (status = axum::http::StatusCode::OK, body = EpicPage),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ApiErrorBody),
        (status = axum::http::StatusCode::BAD_GATEWAY, body = ApiErrorBody),
    )
)]
pub async fn list_epics(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<String>,
    Query(query): Query<EpicQuery>,
) -> Result<Json<EpicPage>, AppError> {
    let catalog = state.products.snapshot();
    let product = catalog.get(&id).ok_or(AppError::UnknownProduct)?;
    let epics = state
        .open_product_epics(&principal.subject, product)
        .await?;
    Ok(Json(page_of(&epics, &query)?))
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct SuggestEpicRequest {
    pub draft: Draft,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct EpicSuggestion {
    /// The epic the assistant thinks the ticket belongs under, or none when nothing fits clearly
    /// or the draft looks like it holds personal data (it is then not sent to the assistant).
    pub epic: Option<EpicView>,
    /// What the suggestion cost in tokens: nothing when no call was made.
    pub usage: TokenUsage,
}

#[derive(Debug, Deserialize)]
struct ModelEpic {
    epic_key: String,
}

fn suggestion_message(draft: &Draft, epics: &[Epic]) -> String {
    let template = template_for(draft.ticket_type);
    let mut out = format!("Ticket ({}): {}\n", template.label, draft.title);
    for field in &draft.fields {
        if field.is_empty() {
            continue;
        }
        let label = template
            .fields
            .iter()
            .find(|spec| spec.key == field.key)
            .map_or(field.key.as_str(), |spec| spec.label);
        let _ = writeln!(out, "{label}: {}", field.text);
        for item in &field.items {
            let _ = writeln!(out, "* {item}");
        }
    }
    out.push_str("\nOpen epics:\n");
    for epic in epics.iter().take(MAX_EPICS_IN_PROMPT) {
        let _ = writeln!(out, "- {}: {}", epic.key, epic.summary);
    }
    out
}

/// `POST /api/products/{id}/epics/suggest`: the epic the assistant would file a draft under.
///
/// # Errors
///
/// 401 without a session, 404 for an unknown product, 502 when the assistant or
/// Jira is unavailable. A draft that looks like it holds personal data is answered with no
/// suggestion, without asking the assistant.
#[utoipa::path(
    post,
    path = "/products/{id}/epics/suggest",
    operation_id = "suggest_epic",
    params(("id" = String, Path, description = "The product's id")),
    request_body = SuggestEpicRequest,
    responses(
        (status = axum::http::StatusCode::OK, body = EpicSuggestion),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ApiErrorBody),
        (status = axum::http::StatusCode::BAD_GATEWAY, body = ApiErrorBody),
    )
)]
pub async fn suggest_epic(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<String>,
    Json(request): Json<SuggestEpicRequest>,
) -> Result<Json<EpicSuggestion>, AppError> {
    let catalog = state.products.snapshot();
    let product = catalog.get(&id).ok_or(AppError::UnknownProduct)?;
    let epics = state
        .open_product_epics(&principal.subject, product)
        .await?;
    if epics.is_empty() {
        return Ok(Json(EpicSuggestion {
            epic: None,
            usage: TokenUsage::default(),
        }));
    }
    let draft = request.draft.normalized();
    // The person can type into a draft, and this sends the whole of it to the assistant, so it
    // gets the same check as a chat turn. A suggestion is only a convenience and the person can
    // still choose an epic themselves, so a draft that looks like it holds personal data is
    // simply not sent: no model call, no suggestion. Only the fact is logged, never the text.
    if draft.texts().any(|text| !pii::find(text).is_empty()) {
        tracing::info!("epic suggestion skipped for possible personal data in the draft");
        return Ok(Json(EpicSuggestion {
            epic: None,
            usage: TokenUsage::default(),
        }));
    }
    let messages = [Message {
        role: Role::User,
        content: suggestion_message(&draft, &epics),
    }];
    let completion = state
        .anthropic
        .complete(EPIC_SYSTEM_PROMPT, &messages, &epic_schema())
        .await?;
    let named: ModelEpic = serde_json::from_str(&completion.text)
        .map_err(|_| AppError::from(crate::anthropic::AnthropicError::Malformed))?;
    // The model's key is only used if it is one of the epics it was shown.
    let epic = epics
        .iter()
        .find(|epic| epic.key == named.epic_key.trim())
        .map(EpicView::from);
    Ok(Json(EpicSuggestion {
        epic,
        usage: completion.usage,
    }))
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    fn epics(count: usize) -> Vec<Epic> {
        (1..=count)
            .map(|n| Epic {
                project_key: "IMPL".to_owned(),
                key: format!("IMPL-{n}"),
                summary: format!("Epic number {n}"),
            })
            .collect()
    }

    fn query(q: Option<&str>, page: Option<u32>, page_size: Option<u32>) -> EpicQuery {
        EpicQuery {
            q: q.map(str::to_owned),
            page,
            page_size,
        }
    }

    #[test]
    fn pages_report_the_total_across_all_pages() {
        let list = epics(45);
        let first = page_of(&list, &query(None, None, Some(20))).expect("valid");
        assert_eq!((first.items.len(), first.total, first.page), (20, 45, 1));
        let final_page = page_of(&list, &query(None, Some(3), Some(20))).expect("valid");
        assert_eq!(final_page.items.len(), 5);
        assert_eq!(final_page.items[0].key, "IMPL-41");
        let beyond = page_of(&list, &query(None, Some(9), Some(20))).expect("valid");
        assert!(beyond.items.is_empty());
        assert_eq!(beyond.total, 45);
    }

    #[test]
    fn the_search_filters_before_it_pages_and_ignores_case() {
        let list = epics(45);
        let found = page_of(&list, &query(Some("NUMBER 4"), None, None)).expect("valid");
        // "Epic number 4" and "Epic number 40" to "Epic number 45".
        assert_eq!(found.total, 7);
        let by_key = page_of(&list, &query(Some("impl-12"), None, None)).expect("valid");
        assert_eq!(by_key.total, 1);
    }

    #[test]
    fn a_page_that_makes_no_sense_is_an_error() {
        let list = epics(3);
        assert!(page_of(&list, &query(None, Some(0), None)).is_err());
        assert!(page_of(&list, &query(None, None, Some(0))).is_err());
        assert!(page_of(&list, &query(None, None, Some(MAX_PAGE_SIZE + 1))).is_err());
        let long = "x".repeat(MAX_QUERY_CHARS + 1);
        assert!(page_of(&list, &query(Some(&long), None, None)).is_err());
    }

    #[test]
    fn the_suggestion_message_lists_the_epics_the_model_may_choose_from() {
        let draft = Draft {
            id: "d".to_owned(),
            ticket_type: crate::templates::TicketType::Task,
            title: "Move it".to_owned(),
            to_be_refined: false,
            story_points: None,
            fields: vec![],
        }
        .normalized();
        let message = suggestion_message(&draft, &epics(2));
        assert!(message.contains("Ticket (Task): Move it"));
        assert!(message.contains("- IMPL-1: Epic number 1\n- IMPL-2: Epic number 2\n"));
    }
}
