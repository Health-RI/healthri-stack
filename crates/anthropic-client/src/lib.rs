//! The connection to the Anthropic Messages API, for servers that ask Claude for an answer that
//! follows a JSON schema. It knows nothing about what is asked: the prompts, the schemas and what
//! is done with the answers belong to the service that uses it.
//!
//! # Who the server says it is
//!
//! A request carries a credential, and there are two ways to hold one (see [`config`]):
//!
//! - a Console **API key**: simple, but a long-lived secret that has to be stored, rotated and
//!   kept out of logs and images;
//! - **workload identity federation**: the server's Azure managed identity gets a short-lived
//!   Entra token from the platform ([`identity`]), and trades it with Anthropic for a short-lived
//!   access token ([`federation`]). Nothing secret is stored; what a leak of an access token would
//!   give an attacker ends within the hour, and access is revoked by archiving the federation
//!   rule in the Console.
//!
//! Either way the credential only ever goes from this server to Anthropic, in a request header.

mod client;
pub mod config;
mod credentials;
mod error;
mod federation;
mod identity;
mod secret;

pub use client::{AnthropicClient, Message, Role};
pub use config::{AnthropicConfig, CredentialsConfig, FederationConfig, IdentityConfig};
pub use error::{AnthropicError, AuthError};
pub use secret::Secret;
