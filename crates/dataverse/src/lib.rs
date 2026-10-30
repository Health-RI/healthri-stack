//! A client for the Dataverse Web API (`OData` v4), and the Microsoft Entra client-credentials
//! token handling it authenticates with.
//!
//! This crate is the protocol layer only. It has no idea which tables exist or what their columns
//! mean: the calling service names entity sets and columns (as `&'static str` constants) and
//! owns the mapping between its own types and Dataverse's. That split keeps the `gacheal_`
//! schema in one place, the service that uses it, and lets this stay generic.
//!
//! Failures never carry a URL or a response body (see [`Error`]): both can hold personal data and
//! both end up in logs.
//!
//! `tools/dataverse-mock` serves the same API in memory for local development and e2e. This
//! crate's contract tests run against it, and, when pointed at a real environment through the
//! `DATAVERSE_CONTRACT_*` variables, against that too.

mod client;
mod error;
mod query;
mod token;

pub use client::{Client, FileDownload, lookup};
pub use error::Error;
pub use query::{Direction, Filter, Query};
pub use token::{
    ClientCredentials, ClientCredentialsConfig, StaticToken, TokenError, TokenProvider,
};
