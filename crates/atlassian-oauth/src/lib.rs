//! Signing people in to Atlassian (OAuth 2.0, "3LO") and calling Jira as them, for the services that
//! create or read Jira content on a person's behalf. It knows nothing about any one app: not its
//! routes, its sessions or what it does with Jira.
//!
//! - [`config`]: the registered app's settings, their parsing, and [`Secret`] for credentials.
//! - [`client`]: the calls to Atlassian: the authorize address, trading a code or a refresh token
//!   for tokens, finding the Jira site and who the person is.
//! - [`connections`]: each person's tokens in memory, kept fresh behind a per-person lock, and the
//!   sign-ins that are waiting for approval.

pub mod client;
pub mod config;
pub mod connections;

pub use client::{AtlassianClient, AtlassianError, Identity, Tokens};
pub use config::{AtlassianConfig, Secret, parse_base_url, parse_callback_url, parse_scopes};
pub use connections::{Connections, PENDING_TTL, Pending, Session, SessionError};
