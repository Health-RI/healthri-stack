//! Where requests are kept, as the rest of the server sees it.
//!
//! [`CaseStore`] and [`ContactDirectory`] are the two things handlers need from Dataverse; the
//! handlers depend on these traits and never on the Dataverse client. Their implementations here
//! map to the real Web API through [`crate::schema`]; tests run those same implementations against
//! `dataverse-mock` rather than keeping a second, hand-written fake in step with them.

use std::fmt::Debug;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use auth_core::Principal;
use axum::body::Bytes;
use dataverse::{ClientCredentials, Direction, Error as DataverseError, Filter, Query, lookup};
use futures_util::{Stream, StreamExt};
use serde_json::{Map, Value, json};
use uuid::Uuid;

use crate::attachment::AttachmentKind;
use crate::comment::Comment;
use crate::request::{Case, ContactId, DatasetRef, SectionUpdate};
use crate::schema::{self, ReadError};

pub type DataverseClient = dataverse::Client<ClientCredentials>;

/// A boxed future, so the traits below can be used as `Arc<dyn ...>` (an `async fn` in a trait
/// can't be).
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// A file's content as it is passed between the client and Dataverse: chunk by chunk, never held
/// whole.
pub type ByteStream = Pin<Box<dyn Stream<Item = Result<Bytes, std::io::Error>> + Send>>;

/// A stored file on its way out.
pub struct Download {
    pub file_name: Option<String>,
    pub content: ByteStream,
}

impl std::fmt::Debug for Download {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Download")
            .field("file_name", &self.file_name)
            .finish_non_exhaustive()
    }
}

/// The most requests one list returns: a person's own requests are few, and a list is one page.
const LIST_LIMIT: u32 = 100;

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("the case store failed")]
    Dataverse(#[from] DataverseError),
    #[error("a stored case could not be read")]
    Unreadable(#[from] ReadError),
}

pub trait CaseStore: Debug + Send + Sync {
    /// Starts a draft owned by `owner`.
    fn create<'a>(
        &'a self,
        owner: ContactId,
        dataset: &'a DatasetRef,
    ) -> BoxFuture<'a, Result<Case, StoreError>>;

    fn get(&self, id: Uuid) -> BoxFuture<'_, Result<Option<Case>, StoreError>>;

    /// The requests `contact` made, newest first.
    fn list_owned(&self, contact: ContactId) -> BoxFuture<'_, Result<Vec<Case>, StoreError>>;

    /// The requests assigned to `contact` as provider, newest first.
    fn list_assigned(&self, contact: ContactId) -> BoxFuture<'_, Result<Vec<Case>, StoreError>>;

    /// Replaces one section's content.
    fn save_section(
        &self,
        id: Uuid,
        update: SectionUpdate,
    ) -> BoxFuture<'_, Result<(), StoreError>>;

    /// Marks a request as handed in.
    fn submit(&self, id: Uuid) -> BoxFuture<'_, Result<(), StoreError>>;

    /// Stores a file as one of a request's attachments, replacing any there.
    fn attach(
        &self,
        id: Uuid,
        kind: AttachmentKind,
        file_name: &str,
        content: ByteStream,
    ) -> BoxFuture<'_, Result<(), StoreError>>;

    /// Removes an attachment.
    fn detach(&self, id: Uuid, kind: AttachmentKind) -> BoxFuture<'_, Result<(), StoreError>>;

    /// The comments on a request, oldest first.
    fn comments(&self, id: Uuid) -> BoxFuture<'_, Result<Vec<Comment>, StoreError>>;

    /// Adds a comment, written by `author`.
    fn comment<'a>(
        &'a self,
        id: Uuid,
        author: &'a str,
        text: &'a str,
    ) -> BoxFuture<'a, Result<Comment, StoreError>>;

    /// An attachment's content, or `None` if there is none of that kind.
    fn download(
        &self,
        id: Uuid,
        kind: AttachmentKind,
    ) -> BoxFuture<'_, Result<Option<Download>, StoreError>>;
}

/// Finds the Dataverse contact for a signed-in person, making one on first sight.
pub trait ContactDirectory: Debug + Send + Sync {
    fn resolve<'a>(
        &'a self,
        principal: &'a Principal,
    ) -> BoxFuture<'a, Result<ContactId, StoreError>>;
}

#[derive(Debug, Clone)]
pub struct DataverseCaseStore {
    client: Arc<DataverseClient>,
}

impl DataverseCaseStore {
    #[must_use]
    pub const fn new(client: Arc<DataverseClient>) -> Self {
        Self { client }
    }

    async fn list_where(&self, filter: Filter) -> Result<Vec<Case>, StoreError> {
        let records: Vec<Value> = self
            .client
            .list(
                schema::CASES,
                &Query::new()
                    .select(schema::CASE_COLUMNS)
                    .filter(filter)
                    .order_by(schema::CREATED_ON, Direction::Descending)
                    .top(LIST_LIMIT),
            )
            .await?;
        records
            .iter()
            .map(|record| schema::read_case(record).map_err(StoreError::from))
            .collect()
    }
}

impl CaseStore for DataverseCaseStore {
    fn create<'a>(
        &'a self,
        owner: ContactId,
        dataset: &'a DatasetRef,
    ) -> BoxFuture<'a, Result<Case, StoreError>> {
        Box::pin(async move {
            let mut body = schema::dataset_columns(dataset);
            let (key, target) = lookup(schema::OWNER_BIND, schema::CONTACTS, owner.0);
            body.insert(key, Value::String(target));
            let created: Value = self.client.create(schema::CASES, &body).await?;
            Ok(schema::read_case(&created)?)
        })
    }

    fn get(&self, id: Uuid) -> BoxFuture<'_, Result<Option<Case>, StoreError>> {
        Box::pin(async move {
            match self
                .client
                .get::<Value>(schema::CASES, id, schema::CASE_COLUMNS)
                .await
            {
                Ok(record) => Ok(Some(schema::read_case(&record)?)),
                Err(DataverseError::NotFound) => Ok(None),
                Err(error) => Err(error.into()),
            }
        })
    }

    fn list_owned(&self, contact: ContactId) -> BoxFuture<'_, Result<Vec<Case>, StoreError>> {
        Box::pin(self.list_where(Filter::eq_guid(schema::OWNER, contact.0)))
    }

    fn list_assigned(&self, contact: ContactId) -> BoxFuture<'_, Result<Vec<Case>, StoreError>> {
        Box::pin(self.list_where(Filter::eq_guid(schema::REVIEWER, contact.0)))
    }

    fn save_section(
        &self,
        id: Uuid,
        update: SectionUpdate,
    ) -> BoxFuture<'_, Result<(), StoreError>> {
        Box::pin(async move {
            let columns = schema::section_columns(&update);
            Ok(self.client.update(schema::CASES, id, &columns).await?)
        })
    }

    fn submit(&self, id: Uuid) -> BoxFuture<'_, Result<(), StoreError>> {
        Box::pin(async move {
            let changes = json!({ schema::SUBMITTED: true });
            Ok(self.client.update(schema::CASES, id, &changes).await?)
        })
    }

    fn attach(
        &self,
        id: Uuid,
        kind: AttachmentKind,
        file_name: &str,
        content: ByteStream,
    ) -> BoxFuture<'_, Result<(), StoreError>> {
        let file_name = file_name.to_owned();
        Box::pin(async move {
            // The file goes straight from the request to Dataverse, chunk by chunk.
            let body = reqwest::Body::wrap_stream(content);
            Ok(self
                .client
                .upload_file(
                    schema::CASES,
                    id,
                    schema::attachment_column(kind),
                    &file_name,
                    body,
                )
                .await?)
        })
    }

    fn detach(&self, id: Uuid, kind: AttachmentKind) -> BoxFuture<'_, Result<(), StoreError>> {
        Box::pin(async move {
            Ok(self
                .client
                .delete_file(schema::CASES, id, schema::attachment_column(kind))
                .await?)
        })
    }

    fn comments(&self, id: Uuid) -> BoxFuture<'_, Result<Vec<Comment>, StoreError>> {
        Box::pin(async move {
            let records: Vec<Value> = self
                .client
                .list(
                    schema::COMMENTS,
                    &Query::new()
                        .select(schema::COMMENT_COLUMNS)
                        .filter(Filter::eq_guid(schema::COMMENT_REGARDING, id))
                        .order_by(schema::CREATED_ON, Direction::Ascending),
                )
                .await?;
            Ok(records.iter().filter_map(schema::read_comment).collect())
        })
    }

    fn comment<'a>(
        &'a self,
        id: Uuid,
        author: &'a str,
        text: &'a str,
    ) -> BoxFuture<'a, Result<Comment, StoreError>> {
        Box::pin(async move {
            let (key, target) = lookup(schema::COMMENT_REGARDING_BIND, schema::CASES, id);
            let body = json!({
                schema::COMMENT_TEXT: text,
                schema::COMMENT_AUTHOR: author,
                schema::COMMENT_DIRECTION: schema::COMMENT_DIRECTION_INCOMING,
                key: target,
            });
            let created: Value = self.client.create(schema::COMMENTS, &body).await?;
            schema::read_comment(&created).ok_or(StoreError::Unreadable(ReadError::MissingId))
        })
    }

    fn download(
        &self,
        id: Uuid,
        kind: AttachmentKind,
    ) -> BoxFuture<'_, Result<Option<Download>, StoreError>> {
        Box::pin(async move {
            match self
                .client
                .download_file(schema::CASES, id, schema::attachment_column(kind))
                .await
            {
                Ok(file) => Ok(Some(Download {
                    file_name: file.file_name,
                    content: Box::pin(
                        file.response
                            .bytes_stream()
                            .map(|chunk| chunk.map_err(std::io::Error::other)),
                    ),
                })),
                Err(DataverseError::NotFound) => Ok(None),
                Err(error) => Err(error.into()),
            }
        })
    }
}

#[derive(Debug, Clone)]
pub struct DataverseContactDirectory {
    client: Arc<DataverseClient>,
}

impl DataverseContactDirectory {
    #[must_use]
    pub const fn new(client: Arc<DataverseClient>) -> Self {
        Self { client }
    }
}

impl ContactDirectory for DataverseContactDirectory {
    /// Matches on the Keycloak subject, which is stable and was issued by the realm this server
    /// trusts. Two first requests from one person arriving at the same instant can each create a
    /// contact; an alternate key on the subject column in Dataverse would rule that out.
    fn resolve<'a>(
        &'a self,
        principal: &'a Principal,
    ) -> BoxFuture<'a, Result<ContactId, StoreError>> {
        Box::pin(async move {
            let existing: Vec<Value> = self
                .client
                .list(
                    schema::CONTACTS,
                    &Query::new()
                        .select(&[schema::CONTACT_ID])
                        .filter(Filter::eq_string(
                            schema::CONTACT_SUBJECT,
                            &principal.subject,
                        ))
                        .top(1),
                )
                .await?;
            if let Some(id) = existing
                .first()
                .and_then(|record| record.get(schema::CONTACT_ID))
                .and_then(Value::as_str)
                .and_then(|id| Uuid::parse_str(id).ok())
            {
                return Ok(ContactId(id));
            }

            // Dataverse requires a last name on a contact; the sign-in name is the least we can
            // store, and the requester's own details live on the request, not here.
            let mut body = Map::new();
            body.insert(
                schema::CONTACT_SUBJECT.to_owned(),
                Value::String(principal.subject.clone()),
            );
            body.insert(
                schema::CONTACT_LAST_NAME.to_owned(),
                Value::String(
                    principal
                        .display_name
                        .clone()
                        .unwrap_or_else(|| principal.subject.clone()),
                ),
            );
            if let Some(email) = &principal.email {
                body.insert(
                    schema::CONTACT_EMAIL.to_owned(),
                    Value::String(email.clone()),
                );
            }
            let created: Value = self.client.create(schema::CONTACTS, &body).await?;
            created
                .get(schema::CONTACT_ID)
                .and_then(Value::as_str)
                .and_then(|id| Uuid::parse_str(id).ok())
                .map(ContactId)
                .ok_or(StoreError::Unreadable(ReadError::MissingId))
        })
    }
}
