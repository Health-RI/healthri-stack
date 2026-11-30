use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::Serialize;
use utoipa::ToSchema;

use crate::{anthropic::AnthropicError, jira::JiraError, pii::PersonalDataKind};

/// Every non-2xx JSON response from this server uses this shape.
#[derive(Debug, Serialize, ToSchema)]
pub struct ApiErrorBody {
    pub error: String,
}

/// The `409` answer to a message or drafts that look like they hold personal data: what was
/// recognised and where, so the client can say so and ask the person to confirm.
#[derive(Debug, Serialize, ToSchema)]
pub struct PersonalDataWarning {
    pub error: String,
    pub kinds: Vec<PersonalDataKind>,
    /// Whether the newest message holds some.
    pub in_message: bool,
    /// The ids of the drafts that hold some, so the client can open them for editing. Drafts go to
    /// the assistant with every turn, and the person can edit them by hand, so what they type
    /// there is checked like a message. The ids are the client's own; no draft text is returned.
    pub draft_ids: Vec<String>,
}

impl PersonalDataWarning {
    #[must_use]
    pub fn new(found: PersonalDataFound) -> Self {
        let what = match (found.in_message, !found.draft_ids.is_empty()) {
            (true, true) => "The message and a draft look like they contain personal data.",
            (false, true) => "A draft looks like it contains personal data.",
            _ => "This message looks like it contains personal data.",
        };
        Self {
            error: format!(
                "{what} Remove it, or confirm that it is not personal data to send it anyway."
            ),
            kinds: found.kinds,
            in_message: found.in_message,
            draft_ids: found.draft_ids,
        }
    }
}

/// What the personal-data check found, and where.
#[derive(Debug)]
pub struct PersonalDataFound {
    pub kinds: Vec<PersonalDataKind>,
    pub in_message: bool,
    /// The drafts that hold some.
    pub draft_ids: Vec<String>,
}

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("sign in to PO Box with your Atlassian account")]
    Unauthenticated,
    #[error("this request did not come from the PO Box client")]
    ForeignOrigin,
    #[error("there is no such product")]
    UnknownProduct,
    #[error("{0}")]
    InvalidRequest(String),
    #[error("the message or a draft may contain personal data")]
    PersonalDataSuspected(PersonalDataFound),
    #[error("the assistant declined this request")]
    AssistantRefused,
    #[error("the assistant is unavailable right now, try again in a moment")]
    AssistantUnavailable,
    #[error("the product text was refreshed a moment ago, try again in a few minutes")]
    RefreshTooSoon,
    #[error("some of the product text could not be fetched from GitHub, try again in a moment")]
    ContextUnavailable,
    #[error("the assistant's answer was cut off, ask for fewer or shorter tickets at a time")]
    AssistantTooLong,
    #[error("the assistant drafted a ticket without filling in any of it, send your message again")]
    AssistantLeftTicketEmpty,
    #[error("Jira refused the ticket: {0}")]
    JiraRejected(String),
    #[error("Jira is unavailable right now, try again in a moment")]
    JiraUnavailable,
    #[error("sign in to Atlassian first: tickets are created in Jira as you")]
    JiraNotConnected,
}

impl From<AnthropicError> for AppError {
    fn from(error: AnthropicError) -> Self {
        // Only the kind is logged: the request and the answer carry what the person wrote.
        tracing::warn!(%error, "the assistant call failed");
        match error {
            AnthropicError::Refused => Self::AssistantRefused,
            AnthropicError::TooLong => Self::AssistantTooLong,
            AnthropicError::Transport(_)
            | AnthropicError::Status(_)
            | AnthropicError::Malformed => Self::AssistantUnavailable,
        }
    }
}

impl From<JiraError> for AppError {
    fn from(error: JiraError) -> Self {
        tracing::warn!(%error, "the Jira call failed");
        match error {
            JiraError::Rejected(message) => Self::JiraRejected(message),
            JiraError::Transport(_) | JiraError::Status(_) | JiraError::Malformed => {
                Self::JiraUnavailable
            }
        }
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        if let Self::PersonalDataSuspected(found) = self {
            let body = PersonalDataWarning::new(found);
            return (StatusCode::CONFLICT, Json(body)).into_response();
        }
        let status = match &self {
            Self::Unauthenticated => StatusCode::UNAUTHORIZED,
            Self::ForeignOrigin => StatusCode::FORBIDDEN,
            // Answered above, with a body of its own.
            Self::PersonalDataSuspected(_) => StatusCode::CONFLICT,
            Self::UnknownProduct => StatusCode::NOT_FOUND,
            Self::InvalidRequest(_) | Self::AssistantRefused | Self::JiraRejected(_) => {
                StatusCode::UNPROCESSABLE_ENTITY
            }
            Self::AssistantUnavailable
            | Self::AssistantTooLong
            | Self::AssistantLeftTicketEmpty
            | Self::JiraUnavailable
            | Self::ContextUnavailable => StatusCode::BAD_GATEWAY,
            Self::RefreshTooSoon => StatusCode::TOO_MANY_REQUESTS,
            // The call needs something that is not there yet: the person's own Jira sign-in.
            Self::JiraNotConnected => StatusCode::PRECONDITION_FAILED,
        };
        (
            status,
            Json(ApiErrorBody {
                error: self.to_string(),
            }),
        )
            .into_response()
    }
}
