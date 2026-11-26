//! What can go wrong, split by where it went wrong. None of these carry a token, a key, a request
//! or an answer, so any of them is safe to log.

#[derive(Debug, thiserror::Error)]
pub enum AuthError {
    #[error("the managed identity endpoint could not be reached: {0}")]
    IdentityUnreachable(reqwest::Error),
    #[error("the managed identity endpoint answered with status {0}")]
    IdentityStatus(u16),
    #[error("the managed identity endpoint's answer had no access token")]
    IdentityMalformed,
    #[error("the token exchange with Anthropic could not be completed: {0}")]
    ExchangeTransport(reqwest::Error),
    #[error("Anthropic refused the token exchange with status {0}")]
    ExchangeStatus(u16),
    #[error("Anthropic's answer to the token exchange was not a usable bearer token")]
    ExchangeMalformed,
}

#[derive(Debug, thiserror::Error)]
pub enum AnthropicError {
    #[error("the server could not get credentials for the Anthropic API: {0}")]
    Auth(#[from] AuthError),
    #[error("the request to the Anthropic API failed: {0}")]
    Transport(#[from] reqwest::Error),
    #[error("the Anthropic API answered with status {0}")]
    Status(u16),
    #[error("the model refused to answer")]
    Refused,
    #[error("the answer was cut off at the token limit")]
    TooLong,
    #[error("the answer had no text in the expected shape")]
    Malformed,
}
