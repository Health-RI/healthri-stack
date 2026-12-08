//! `GET /api/about`: the FAIR Data Point's description of itself, for its front page.
//!
//! The record is deployment configuration (set through environment variables at startup, see
//! `main.rs`), not stored data: every deployment says who it is, and nothing is substituted when a
//! value is missing. It is public because it says nothing about any resource or person, only what
//! the operator chose to publish about the service.

use axum::Json;
use axum::extract::State;
use serde::Serialize;
use utoipa::ToSchema;

use crate::AppState;

/// What this FAIR Data Point says about itself.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct About {
    /// The name of this FAIR Data Point.
    pub title: String,
    /// A short text on what it describes and who it is for.
    pub description: String,
    /// The organisation that runs it.
    pub publisher: String,
}

/// Answers with the FAIR Data Point's own description. No sign-in is needed.
#[utoipa::path(
    get,
    path = "/about",
    operation_id = "about",
    security(()),
    responses((status = 200, description = "The FAIR Data Point's description of itself", body = About))
)]
pub async fn get(State(state): State<AppState>) -> Json<About> {
    Json(state.about.as_ref().clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serialises_every_field() -> Result<(), serde_json::Error> {
        let about = About {
            title: "T".into(),
            description: "D".into(),
            publisher: "P".into(),
        };
        let json = serde_json::to_value(&about)?;
        assert_eq!(
            json,
            serde_json::json!({"title": "T", "description": "D", "publisher": "P"})
        );
        Ok(())
    }
}
