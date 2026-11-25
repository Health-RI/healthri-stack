use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::Serialize;
use utoipa::ToSchema;

use crate::{anthropic::AnthropicError, jira::JiraError};

/// Every non-2xx JSON response from this server uses this shape.
#[derive(Debug, Serialize, ToSchema)]
pub struct ApiErrorBody {
    pub error: String,
}

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("using PO Box needs the {0} role")]
    MissingRole(&'static str),
    #[error("there is no such product")]
    UnknownProduct,
    #[error("{0}")]
    InvalidRequest(String),
    #[error("the assistant declined this request")]
    AssistantRefused,
    #[error("the assistant is unavailable right now, try again in a moment")]
    AssistantUnavailable,
    #[error("the assistant's answer was cut off, ask for fewer or shorter tickets at a time")]
    AssistantTooLong,
    #[error("Jira refused the ticket: {0}")]
    JiraRejected(String),
    #[error("Jira is unavailable right now, try again in a moment")]
    JiraUnavailable,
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
        let status = match &self {
            Self::MissingRole(_) => StatusCode::FORBIDDEN,
            Self::UnknownProduct => StatusCode::NOT_FOUND,
            Self::InvalidRequest(_) | Self::AssistantRefused | Self::JiraRejected(_) => {
                StatusCode::UNPROCESSABLE_ENTITY
            }
            Self::AssistantUnavailable | Self::AssistantTooLong | Self::JiraUnavailable => {
                StatusCode::BAD_GATEWAY
            }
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
