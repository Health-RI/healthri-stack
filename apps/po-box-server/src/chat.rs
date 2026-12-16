//! `POST /api/chat`: one turn of the conversation.
//!
//! The server keeps nothing between turns. The client sends the whole conversation and the
//! drafts as they stand, and gets back the assistant's reply and the drafts after the turn. That
//! keeps drafts in the browser (they are never stored here) and lets any server instance answer
//! any turn.

use std::collections::HashSet;

use axum::{Json, extract::State};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{
    AppState,
    anthropic::{Message, Role},
    difficulty::DifficultyMatrix,
    draft::{Draft, DraftField, StoryPoints},
    error::{ApiErrorBody, AppError, PersonalDataFound, PersonalDataWarning},
    pii,
    products::Product,
    prompt::{NEW_DRAFT_ID, chat_schema, system_prompt, turn_message},
    questions::{self, Question},
    templates::TicketType,
};

/// The most messages one conversation may hold; past this the person starts a new one.
pub const MAX_MESSAGES: usize = 40;
pub const MAX_MESSAGE_CHARS: usize = 8_000;
pub const MAX_DRAFTS: usize = 10;
/// The most the drafts may take up once serialised, as they are sent to the model every turn.
pub const MAX_DRAFTS_CHARS: usize = 60_000;
const DRAFT_ID_PREFIX: &str = "draft-";

#[derive(Debug, Clone, Deserialize, ToSchema)]
pub struct ChatMessage {
    pub role: Role,
    pub content: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ChatRequest {
    pub product_id: String,
    /// The conversation so far, oldest first, ending with what the person just wrote.
    pub messages: Vec<ChatMessage>,
    /// The drafts as they stand before this turn.
    pub drafts: Vec<Draft>,
    /// Set when the person has been told the latest message looks like it holds personal data and
    /// chose to send it anyway. Without it such a message is held back with a `409`.
    #[serde(default)]
    pub acknowledge_personal_data: bool,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ChatResponse {
    pub reply: String,
    /// The drafts after this turn, in the order they should be shown.
    pub drafts: Vec<Draft>,
    /// What the assistant asks before it can draft, or to fill in a `TBC`, with answers to pick
    /// from. Empty when it has nothing to ask. They belong to this reply only: the person answers
    /// them in their next message.
    pub questions: Vec<Question>,
}

/// The moving parts the assistant says a story touches.
///
/// They are the systems or repositories, or the modules or subcomponents of a system, each named
/// in a few words. The server counts them and looks the points up in the difficulty matrix, so
/// the scale is applied the same way every time rather than by the model's judgement.
#[derive(Debug, Deserialize)]
pub struct ModelStoryPoints {
    pub moving_parts: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct ModelTicket {
    pub id: String,
    pub ticket_type: TicketType,
    pub title: String,
    #[serde(default)]
    pub fields: Vec<DraftField>,
    #[serde(default)]
    pub story_points: Option<ModelStoryPoints>,
}

#[derive(Debug, Deserialize)]
pub struct ModelTurn {
    pub reply: String,
    #[serde(default)]
    pub tickets: Vec<ModelTicket>,
    #[serde(default)]
    pub remove: Vec<String>,
    #[serde(default)]
    pub questions: Vec<Question>,
}

fn invalid(message: &str) -> AppError {
    AppError::InvalidRequest(message.to_owned())
}

fn validate(request: &ChatRequest) -> Result<(), AppError> {
    let messages = &request.messages;
    if messages.is_empty() {
        return Err(invalid("Write a message first"));
    }
    if messages.len() > MAX_MESSAGES {
        return Err(invalid("This conversation is too long: start a new one"));
    }
    for (index, message) in messages.iter().enumerate() {
        let expected = if index % 2 == 0 {
            Role::User
        } else {
            Role::Assistant
        };
        if message.role != expected {
            return Err(invalid("Messages must alternate, starting with the person"));
        }
        if message.content.trim().is_empty() {
            return Err(invalid("A message is empty"));
        }
        if message.content.chars().count() > MAX_MESSAGE_CHARS {
            return Err(invalid("A message is too long"));
        }
    }
    if messages.last().is_some_and(|last| last.role != Role::User) {
        return Err(invalid(
            "The conversation must end with the person's message",
        ));
    }
    if request.drafts.len() > MAX_DRAFTS {
        return Err(invalid(
            "There are too many drafts: create or remove some first",
        ));
    }
    let size = serde_json::to_string(&request.drafts).map_or(usize::MAX, |json| json.len());
    if size > MAX_DRAFTS_CHARS {
        return Err(invalid("The drafts are too long"));
    }
    Ok(())
}

/// What the personal-data check found in the drafts.
struct DraftFindings {
    /// The drafts that appear to hold some, in the order they were sent.
    draft_ids: Vec<String>,
    /// Their kinds across all of them, each once, in a fixed order.
    kinds: Vec<pii::PersonalDataKind>,
}

fn personal_data_in_drafts(drafts: &[Draft]) -> DraftFindings {
    let mut draft_ids = Vec::new();
    let mut kinds = Vec::new();
    for draft in drafts {
        let found: Vec<_> = draft.texts().flat_map(pii::find).collect();
        if !found.is_empty() {
            draft_ids.push(draft.id.clone());
            kinds.extend(found);
        }
    }
    kinds.sort_unstable();
    kinds.dedup();
    DraftFindings { draft_ids, kinds }
}

/// The next `draft-N` id not used by any of `ids`.
fn next_id<'a>(ids: impl Iterator<Item = &'a str>) -> String {
    let highest = ids
        .filter_map(|id| id.strip_prefix(DRAFT_ID_PREFIX)?.parse::<u32>().ok())
        .max()
        .unwrap_or(0);
    format!("{DRAFT_ID_PREFIX}{}", highest.saturating_add(1))
}

/// Applies the assistant's answer to the drafts: a ticket with the id of an existing draft
/// updates it in place, any other ticket is added under a new id, and `remove` deletes.
///
/// An update changes or adds content but never erases it: a field the answer leaves empty keeps
/// what the draft held (see [`Draft::keeping_content_of`]). Tickets of a type the product's Jira
/// project cannot take are dropped, and so are new tickets past [`MAX_DRAFTS`]; the answer is the
/// model's, so none of it is trusted to fit.
///
/// # Errors
///
/// [`AppError::AssistantLeftTicketEmpty`] for a new ticket with nothing in any of its fields.
/// Showing it would be an empty card under a reply that says it was drafted, and dropping it
/// would leave a reply about a draft that does not exist; failing the turn lets the person
/// resend instead (the client keeps their message when a turn fails).
pub fn apply_turn(
    product: &Product,
    matrix: &DifficultyMatrix,
    existing: Vec<Draft>,
    turn: ModelTurn,
) -> Result<Vec<Draft>, AppError> {
    let supported = product.jira.issue_types.supported();
    let mut drafts = existing;
    for ticket in turn.tickets {
        if !supported.contains(&ticket.ticket_type) {
            continue;
        }
        let position = drafts.iter().position(|draft| draft.id == ticket.id);
        let is_new = position.is_none();
        if is_new && drafts.len() >= MAX_DRAFTS {
            continue;
        }
        let suggested = ticket
            .story_points
            .as_ref()
            .and_then(|points| suggestion(points, matrix));
        let id = if is_new || ticket.id == NEW_DRAFT_ID {
            next_id(drafts.iter().map(|draft| draft.id.as_str()))
        } else {
            ticket.id
        };
        let draft = Draft {
            id,
            ticket_type: ticket.ticket_type,
            title: ticket.title,
            // The assistant never sets the flag: a new ticket starts unchecked, and an update
            // keeps the person's choice (below).
            to_be_refined: false,
            // What the assistant suggests for a new story; an update decides below.
            story_points: suggested.clone(),
            fields: ticket.fields,
        }
        .normalized();
        match position {
            Some(index) => {
                let before = &drafts[index];
                // The person's points (no reason) are never replaced; the assistant's own
                // suggestion may be revised, and a draft keeps the points it has when the answer
                // brings none. Whether a story is what carries them is `normalized`'s rule.
                let story_points = match &before.story_points {
                    Some(points) if points.reason.is_none() => before.story_points.clone(),
                    _ => suggested.or_else(|| before.story_points.clone()),
                };
                let updated = Draft {
                    to_be_refined: before.to_be_refined,
                    story_points,
                    ..draft.keeping_content_of(before)
                }
                .normalized();
                drafts[index] = updated;
            }
            None if draft.has_no_field_content() => {
                // Only the fact is logged, never the ticket.
                tracing::warn!("the assistant drafted a ticket with no field content");
                return Err(AppError::AssistantLeftTicketEmpty);
            }
            None => drafts.push(draft),
        }
    }
    drafts.retain(|draft| !turn.remove.contains(&draft.id));
    Ok(drafts)
}

/// The assistant's story points as a draft holds them, or nothing when there is no moving part
/// to count. The moving parts are trimmed and those named twice (ignoring case) counted once; the
/// points are the matrix's value for how many remain, and the reason names them, so it says what
/// was counted and never an amount of time.
fn suggestion(points: &ModelStoryPoints, matrix: &DifficultyMatrix) -> Option<StoryPoints> {
    let mut seen = HashSet::new();
    let parts: Vec<&str> = points
        .moving_parts
        .iter()
        // A trailing full stop is dropped, as the reason ends in one of its own.
        .map(|part| part.trim().trim_end_matches('.').trim_end())
        .filter(|part| !part.is_empty() && seen.insert(part.to_lowercase()))
        .collect();
    let count = u32::try_from(parts.len()).ok()?;
    let value = matrix.points_for(count)?;
    let noun = if count == 1 {
        "moving part"
    } else {
        "moving parts"
    };
    Some(StoryPoints {
        value,
        reason: Some(format!("{count} {noun}: {}.", parts.join(", "))),
    })
}

/// `POST /api/chat`: the assistant's reply to the latest message, and the updated drafts.
///
/// # Errors
///
/// 401 without a session, 404 for an unknown product, 409 for a latest message or drafts that
/// look like they hold personal data (unless acknowledged), 422 for a conversation or drafts that
/// break the limits or an answer the assistant refused, 502 when the assistant is unavailable.
#[utoipa::path(
    post,
    path = "/chat",
    operation_id = "chat",
    request_body = ChatRequest,
    responses(
        (status = axum::http::StatusCode::OK, body = ChatResponse),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::CONFLICT, body = PersonalDataWarning),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ApiErrorBody),
        (status = axum::http::StatusCode::BAD_GATEWAY, body = ApiErrorBody),
    )
)]
pub async fn chat(
    State(state): State<AppState>,
    Json(request): Json<ChatRequest>,
) -> Result<Json<ChatResponse>, AppError> {
    let product = state
        .products
        .get(&request.product_id)
        .ok_or(AppError::UnknownProduct)?;
    validate(&request)?;

    let drafts: Vec<Draft> = request.drafts.into_iter().map(Draft::normalized).collect();

    // Only the newest message is checked: the earlier ones were already sent (or confirmed). The
    // drafts are checked every turn, as they go to the assistant every turn and the person can
    // type into them.
    if !request.acknowledge_personal_data
        && let Some(latest) = request.messages.last()
    {
        let in_message = pii::find(&latest.content);
        let in_drafts = personal_data_in_drafts(&drafts);
        if !in_message.is_empty() || !in_drafts.draft_ids.is_empty() {
            let mut kinds = [in_message.as_slice(), in_drafts.kinds.as_slice()].concat();
            kinds.sort_unstable();
            kinds.dedup();
            // Only the kinds and how many drafts are logged, never the text.
            tracing::info!(
                ?kinds,
                in_message = !in_message.is_empty(),
                drafts = in_drafts.draft_ids.len(),
                "request held back for possible personal data"
            );
            return Err(AppError::PersonalDataSuspected(PersonalDataFound {
                kinds,
                in_message: !in_message.is_empty(),
                draft_ids: in_drafts.draft_ids,
            }));
        }
    }

    let last = request.messages.len() - 1;
    let messages: Vec<Message> = request
        .messages
        .iter()
        .enumerate()
        .map(|(index, message)| Message {
            role: message.role,
            content: if index == last {
                turn_message(&message.content, &drafts)
            } else {
                message.content.clone()
            },
        })
        .collect();

    // A message is never answered from old product text: when the repository has changed this
    // waits for the new text to be built (the client has already told the person, see
    // `api::prepare_context`), and a build already running is waited for, not started again.
    state.context.wait_until_ready(product).await;
    let background = state.context.background(product);
    let text = state
        .anthropic
        .complete(
            &system_prompt(product, background.as_deref(), &state.difficulty),
            &messages,
            &chat_schema(product),
        )
        .await?;
    let mut turn: ModelTurn = serde_json::from_str(&text)
        .map_err(|_| AppError::from(crate::anthropic::AnthropicError::Malformed))?;

    let reply = turn.reply.trim().to_owned();
    if reply.is_empty() {
        // An empty reply would be stored as an empty assistant message, which `validate` then
        // rejects on every later turn. There is no sensible reply to put in its place, so the turn
        // fails and the person resends. Only the fact is logged, never the answer.
        tracing::warn!("the assistant answered with an empty reply");
        return Err(AppError::AssistantUnavailable);
    }
    let asked = !turn.questions.is_empty();
    let questions = questions::sanitize(std::mem::take(&mut turn.questions));
    let drafts = apply_turn(product, &state.difficulty, drafts, turn)?;
    if asked && questions.is_empty() && drafts.is_empty() {
        // The reply announces questions, but none survived and there is no draft either: the
        // person would be left with nothing to answer or read. Fail the turn so they can resend.
        tracing::warn!("every question the assistant asked was dropped and there is no draft");
        return Err(AppError::AssistantUnavailable);
    }
    Ok(Json(ChatResponse {
        reply,
        drafts,
        questions,
    }))
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use super::*;
    use crate::products::ProductCatalog;

    const PRODUCTS: &str = r#"{"products": [
        {"id": "a", "name": "A", "summary": "s", "description": "d",
         "jira": {"project_key": "IMPL", "board_id": 1, "issue_types": {"task": "Task", "bug": "Bug"}}},
        {"id": "s", "name": "S", "summary": "s", "description": "d",
         "jira": {"project_key": "IMPL", "board_id": 1, "issue_types": {"task": "Task", "story": "Story"}}}
    ]}"#;

    const MATRIX: &str = r#"{"levels": [
        {"points": 1, "moving_parts": {"min": 1, "max": 1}},
        {"points": 3, "moving_parts": {"min": 2, "max": 3}},
        {"points": 7, "moving_parts": {"min": 4}}
    ]}"#;

    fn matrix() -> DifficultyMatrix {
        DifficultyMatrix::from_json(MATRIX).expect("valid")
    }

    /// `apply_turn` with the test matrix.
    fn apply(
        product: &Product,
        existing: Vec<Draft>,
        turn: ModelTurn,
    ) -> Result<Vec<Draft>, AppError> {
        apply_turn(product, &matrix(), existing, turn)
    }

    fn catalog() -> ProductCatalog {
        ProductCatalog::from_json(PRODUCTS).expect("valid")
    }

    fn draft(id: &str, title: &str) -> Draft {
        Draft {
            id: id.to_owned(),
            ticket_type: TicketType::Task,
            title: title.to_owned(),
            to_be_refined: false,
            story_points: None,
            fields: vec![],
        }
        .normalized()
    }

    fn text_field(key: &str, text: &str) -> DraftField {
        DraftField {
            key: key.to_owned(),
            text: text.to_owned(),
            items: vec![],
        }
    }

    /// A draft that already holds content in two fields, as one the person has been working on.
    fn written_draft(id: &str) -> Draft {
        Draft {
            id: id.to_owned(),
            ticket_type: TicketType::Task,
            title: "Move the catalogue".to_owned(),
            to_be_refined: false,
            story_points: None,
            fields: vec![
                text_field("context", "Needed before release."),
                DraftField {
                    key: "todo".to_owned(),
                    text: String::new(),
                    items: vec!["Do it".to_owned()],
                },
            ],
        }
        .normalized()
    }

    fn ticket_with(
        id: &str,
        ticket_type: TicketType,
        title: &str,
        fields: Vec<DraftField>,
    ) -> ModelTicket {
        ModelTicket {
            id: id.to_owned(),
            ticket_type,
            title: title.to_owned(),
            fields,
            story_points: None,
        }
    }

    /// A ticket with something written in it, which is what a usable answer has.
    fn ticket(id: &str, ticket_type: TicketType, title: &str) -> ModelTicket {
        ticket_with(id, ticket_type, title, vec![text_field("context", "Why.")])
    }

    fn turn(tickets: Vec<ModelTicket>, remove: &[&str]) -> ModelTurn {
        ModelTurn {
            reply: "ok".to_owned(),
            tickets,
            remove: remove.iter().map(|id| (*id).to_owned()).collect(),
            questions: vec![],
        }
    }

    #[test]
    fn a_new_ticket_gets_the_next_free_id() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        let existing = vec![draft("draft-1", "one"), draft("draft-4", "four")];
        let result = apply(
            product,
            existing,
            turn(vec![ticket(NEW_DRAFT_ID, TicketType::Task, "five")], &[]),
        )
        .expect("the turn applies");
        assert_eq!(result.last().map(|d| d.id.as_str()), Some("draft-5"));
        assert_eq!(result.len(), 3);
    }

    #[test]
    fn a_ticket_with_an_existing_id_replaces_that_draft_in_place() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        let existing = vec![draft("draft-1", "one"), draft("draft-2", "two")];
        let result = apply(
            product,
            existing,
            turn(
                vec![ticket("draft-1", TicketType::Bug, "one, as a bug")],
                &[],
            ),
        )
        .expect("the turn applies");
        assert_eq!(result[0].id, "draft-1");
        assert_eq!(result[0].ticket_type, TicketType::Bug);
        assert_eq!(result[0].title, "one, as a bug");
        assert_eq!(result[1].title, "two");
    }

    #[test]
    fn an_update_by_the_assistant_keeps_the_persons_to_be_refined_flag() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        let flagged = Draft {
            to_be_refined: true,
            ..draft("draft-1", "one")
        };
        let result = apply(
            product,
            vec![flagged],
            turn(
                vec![ticket("draft-1", TicketType::Task, "one, reworded")],
                &[],
            ),
        )
        .expect("the turn applies");
        assert_eq!(result[0].title, "one, reworded");
        assert!(result[0].to_be_refined);
    }

    #[test]
    fn a_new_ticket_from_the_assistant_starts_unflagged() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        let result = apply(
            product,
            vec![],
            turn(vec![ticket(NEW_DRAFT_ID, TicketType::Task, "new")], &[]),
        )
        .expect("the turn applies");
        assert!(!result[0].to_be_refined);
    }

    #[test]
    fn an_id_the_model_made_up_is_replaced_by_a_fresh_one() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        let result = apply(
            product,
            vec![],
            turn(vec![ticket("whatever", TicketType::Task, "t")], &[]),
        )
        .expect("the turn applies");
        assert_eq!(result[0].id, "draft-1");
    }

    #[test]
    fn remove_deletes_and_wins_over_an_update_of_the_same_draft() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        let existing = vec![draft("draft-1", "one"), draft("draft-2", "two")];
        let result = apply(
            product,
            existing,
            turn(
                vec![ticket("draft-1", TicketType::Task, "changed")],
                &["draft-1"],
            ),
        )
        .expect("the turn applies");
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].id, "draft-2");
    }

    #[test]
    fn a_type_the_project_cannot_take_is_dropped() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        let result = apply(
            product,
            vec![],
            turn(
                vec![ticket(NEW_DRAFT_ID, TicketType::Spike, "no spikes here")],
                &[],
            ),
        )
        .expect("the turn applies");
        assert!(result.is_empty());
    }

    #[test]
    fn new_tickets_past_the_cap_are_dropped() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        let existing: Vec<Draft> = (1..=MAX_DRAFTS)
            .map(|n| draft(&format!("draft-{n}"), "t"))
            .collect();
        let result = apply(
            product,
            existing,
            turn(
                vec![ticket(NEW_DRAFT_ID, TicketType::Task, "one too many")],
                &[],
            ),
        )
        .expect("the turn applies");
        assert_eq!(result.len(), MAX_DRAFTS);
    }

    #[test]
    fn an_answer_with_only_the_changed_field_does_not_wipe_the_others() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        let result = apply(
            product,
            vec![written_draft("draft-1")],
            turn(
                vec![ticket_with(
                    "draft-1",
                    TicketType::Task,
                    "Move the catalogue",
                    vec![DraftField {
                        key: "dependencies".to_owned(),
                        text: String::new(),
                        items: vec!["N/A".to_owned()],
                    }],
                )],
                &[],
            ),
        )
        .expect("the turn applies");
        let kept = written_draft("draft-1");
        assert_eq!(result[0].fields[0], kept.fields[0], "context was erased");
        assert_eq!(result[0].fields[1], kept.fields[1], "to-do was erased");
        let dependencies = result[0]
            .fields
            .iter()
            .find(|f| f.key == "dependencies")
            .expect("the template has dependencies");
        assert_eq!(dependencies.items, ["N/A"], "the change itself was lost");
    }

    #[test]
    fn an_answer_cannot_erase_a_field_by_returning_it_empty() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        let result = apply(
            product,
            vec![written_draft("draft-1")],
            turn(
                vec![ticket_with(
                    "draft-1",
                    TicketType::Task,
                    "New title",
                    vec![text_field("context", "")],
                )],
                &[],
            ),
        )
        .expect("the turn applies");
        assert_eq!(result[0].title, "New title");
        assert_eq!(result[0].fields[0].text, "Needed before release.");
    }

    #[test]
    fn a_new_ticket_with_nothing_in_any_field_fails_the_turn() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        let result = apply(
            product,
            vec![written_draft("draft-1")],
            turn(
                vec![ticket_with(NEW_DRAFT_ID, TicketType::Task, "Empty", vec![])],
                &[],
            ),
        );
        assert!(matches!(result, Err(AppError::AssistantLeftTicketEmpty)));
    }

    #[test]
    fn an_empty_ticket_of_a_type_the_project_cannot_take_is_dropped_not_an_error() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        let result = apply(
            product,
            vec![],
            turn(
                vec![ticket_with(NEW_DRAFT_ID, TicketType::Spike, "No", vec![])],
                &[],
            ),
        )
        .expect("the turn applies");
        assert!(result.is_empty());
    }

    #[test]
    fn updating_a_draft_that_is_still_empty_with_nothing_new_is_not_an_error() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        let result = apply(
            product,
            vec![draft("draft-1", "one")],
            turn(
                vec![ticket_with(
                    "draft-1",
                    TicketType::Task,
                    "one, retitled",
                    vec![],
                )],
                &[],
            ),
        )
        .expect("the turn applies");
        assert_eq!(result[0].title, "one, retitled");
    }

    fn request(roles: &[Role]) -> ChatRequest {
        ChatRequest {
            product_id: "a".to_owned(),
            messages: roles
                .iter()
                .map(|role| ChatMessage {
                    role: *role,
                    content: "hi".to_owned(),
                })
                .collect(),
            drafts: vec![],
            acknowledge_personal_data: false,
        }
    }

    #[test]
    fn a_conversation_must_alternate_and_end_with_the_person() {
        assert!(validate(&request(&[Role::User])).is_ok());
        assert!(validate(&request(&[Role::User, Role::Assistant, Role::User])).is_ok());
        assert!(validate(&request(&[])).is_err());
        assert!(validate(&request(&[Role::Assistant])).is_err());
        assert!(validate(&request(&[Role::User, Role::User])).is_err());
        assert!(validate(&request(&[Role::User, Role::Assistant])).is_err());
    }

    #[test]
    fn limits_on_length_are_enforced() {
        let mut long = request(&[Role::User]);
        long.messages[0].content = "x".repeat(MAX_MESSAGE_CHARS + 1);
        assert!(validate(&long).is_err());

        let mut blank = request(&[Role::User]);
        blank.messages[0].content = "   ".to_owned();
        assert!(validate(&blank).is_err());

        let mut many = request(&[Role::User]);
        many.drafts = (0..=MAX_DRAFTS)
            .map(|n| draft(&format!("draft-{n}"), "t"))
            .collect();
        assert!(validate(&many).is_err());
    }

    /// A story ticket as the assistant answers it, with the moving parts it names, if any.
    fn story_ticket(id: &str, moving_parts: Option<&[&str]>) -> ModelTicket {
        ModelTicket {
            story_points: moving_parts.map(|parts| ModelStoryPoints {
                moving_parts: parts.iter().map(|part| (*part).to_owned()).collect(),
            }),
            ..ticket_with(
                id,
                TicketType::Story,
                "See my drafts",
                vec![text_field(
                    "story",
                    "As a steward, I want to see my drafts.",
                )],
            )
        }
    }

    fn story_product() -> Product {
        catalog().get("s").expect("exists").clone()
    }

    fn points(value: u32, reason: Option<&str>) -> StoryPoints {
        StoryPoints {
            value,
            reason: reason.map(str::to_owned),
        }
    }

    fn only_draft(result: &[Draft]) -> &Draft {
        assert_eq!(result.len(), 1);
        &result[0]
    }

    #[test]
    fn a_new_story_gets_the_points_for_the_number_of_moving_parts_and_a_reason_naming_them() {
        let cases: [(&[&str], u32, &str); 3] = [
            (&["po-box-server"], 1, "1 moving part: po-box-server."),
            (
                &["po-box-server", "po-box-client"],
                3,
                "2 moving parts: po-box-server, po-box-client.",
            ),
            (
                &["server", "client", "Jira", "the difficulty matrix", "docs"],
                7,
                "5 moving parts: server, client, Jira, the difficulty matrix, docs.",
            ),
        ];
        for (parts, value, reason) in cases {
            let result = apply(
                &story_product(),
                vec![],
                turn(vec![story_ticket(NEW_DRAFT_ID, Some(parts))], &[]),
            )
            .expect("the turn applies");
            assert_eq!(
                only_draft(&result).story_points,
                Some(points(value, Some(reason))),
                "{parts:?}"
            );
        }
    }

    #[test]
    fn a_moving_part_named_twice_or_blank_is_not_counted() {
        let parts: &[&str] = &["  po-box-server ", "PO-Box-Server.", "  ", " . ", "Jira."];
        let result = apply(
            &story_product(),
            vec![],
            turn(vec![story_ticket(NEW_DRAFT_ID, Some(parts))], &[]),
        )
        .expect("the turn applies");
        assert_eq!(
            only_draft(&result).story_points,
            Some(points(3, Some("2 moving parts: po-box-server, Jira.")))
        );
    }

    #[test]
    fn a_story_without_moving_parts_gets_no_points() {
        let blank: &[&str] = &["  "];
        for parts in [Some(&[][..]), Some(blank), None] {
            let result = apply(
                &story_product(),
                vec![],
                turn(vec![story_ticket(NEW_DRAFT_ID, parts)], &[]),
            )
            .expect("the turn applies");
            assert_eq!(only_draft(&result).story_points, None, "{parts:?}");
        }
    }

    #[test]
    fn a_task_gets_no_points_even_when_the_assistant_sends_some() {
        let task = ModelTicket {
            story_points: Some(ModelStoryPoints {
                moving_parts: vec!["server".to_owned(), "client".to_owned()],
            }),
            ..ticket("whatever", TicketType::Task, "t")
        };
        let result =
            apply(&story_product(), vec![], turn(vec![task], &[])).expect("the turn applies");
        assert_eq!(only_draft(&result).story_points, None);
    }

    #[test]
    fn the_assistant_may_revise_its_own_suggestion_but_never_the_persons_points() {
        let product = story_product();
        let suggested = Draft {
            ticket_type: TicketType::Story,
            story_points: Some(points(3, Some("2 moving parts: server, client."))),
            ..draft("draft-1", "See my drafts")
        };
        let chosen = Draft {
            story_points: Some(points(1, None)),
            ..suggested.clone()
        };
        let grown: &[&str] = &["server", "client", "Jira", "docs"];
        let revision = || turn(vec![story_ticket("draft-1", Some(grown))], &[]);

        let revised = apply(&product, vec![suggested], revision()).expect("applies");
        assert_eq!(
            only_draft(&revised).story_points,
            Some(points(
                7,
                Some("4 moving parts: server, client, Jira, docs.")
            ))
        );

        let kept = apply(&product, vec![chosen], revision()).expect("applies");
        assert_eq!(only_draft(&kept).story_points, Some(points(1, None)));
    }

    #[test]
    fn an_update_that_brings_no_points_keeps_the_points_the_draft_has() {
        let product = story_product();
        for before in [
            Some(points(3, Some("2 moving parts: server, client."))),
            Some(points(1, None)),
        ] {
            let existing = Draft {
                ticket_type: TicketType::Story,
                story_points: before.clone(),
                ..draft("draft-1", "See my drafts")
            };
            let result = apply(
                &product,
                vec![existing],
                turn(vec![story_ticket("draft-1", None)], &[]),
            )
            .expect("applies");
            assert_eq!(only_draft(&result).story_points, before);
        }
    }

    #[test]
    fn a_story_turned_into_a_task_loses_its_points() {
        let existing = Draft {
            ticket_type: TicketType::Story,
            story_points: Some(points(3, Some("2 moving parts: server, client."))),
            ..draft("draft-1", "See my drafts")
        };
        let result = apply(
            &story_product(),
            vec![existing],
            turn(vec![ticket("draft-1", TicketType::Task, "Now a task")], &[]),
        )
        .expect("applies");
        assert_eq!(only_draft(&result).ticket_type, TicketType::Task);
        assert_eq!(only_draft(&result).story_points, None);
    }
}
