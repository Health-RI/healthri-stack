//! The catalogue the service reads datasets from.
//!
//! The sync logic needs two things of it: the ids of every dataset that should be at the NCP,
//! and one dataset as HealthDCAT-AP Turtle. [`crate::piveau`] is the source in use;
//! [`crate::ckan`] is kept but not wired in.

use std::future::Future;

/// A source failure, as the sync logic sees it: something to log and give up the step on.
pub type SourceError = Box<dyn std::error::Error + Send + Sync>;

/// A catalogue to read datasets from.
pub trait Source {
    /// The ids of every dataset that should be at the NCP.
    ///
    /// All or nothing: the caller reads a dataset missing from the list as deleted, so a list
    /// that may be incomplete must be an error, never a shorter list.
    fn dataset_ids(&self) -> impl Future<Output = Result<Vec<String>, SourceError>> + Send;

    /// One dataset as HealthDCAT-AP Turtle, or `None` if the source doesn't have it (any more).
    fn dataset_turtle(
        &self,
        id: &str,
    ) -> impl Future<Output = Result<Option<String>, SourceError>> + Send;
}
