use reqwest::StatusCode;

/// Why a Dataverse call failed.
///
/// Nothing here carries a request URL or a response body: a URL can hold a `$filter` value (an
/// email, say) and a body can echo a record, and both end up in logs through `Display`. The
/// service's own error `code` is kept, since it is what one actually branches on.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("the request to Dataverse could not be completed")]
    Transport(#[source] reqwest::Error),
    #[error("Dataverse refused the request: {status} (code {code})", code = .code.as_deref().unwrap_or("none"))]
    Status {
        status: StatusCode,
        code: Option<String>,
    },
    #[error("the record or file does not exist")]
    NotFound,
    #[error("Dataverse sent a response this client could not read")]
    Decode(#[source] reqwest::Error),
    #[error("the file name cannot be sent")]
    InvalidFileName,
    #[error("could not obtain an access token for Dataverse")]
    Token(#[from] crate::TokenError),
}

impl Error {
    /// A transport failure, with the URL stripped (see the type's docs).
    pub(crate) fn transport(error: reqwest::Error) -> Self {
        Self::Transport(error.without_url())
    }

    pub(crate) fn decode(error: reqwest::Error) -> Self {
        Self::Decode(error.without_url())
    }
}
