//! What a request looks like to the rest of this server, independent of how Dataverse stores it.

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::attachment::AttachmentInfo;
use crate::sections::{
    ApprovalsSection, ConfirmationSection, ProjectSection, RequestorSection, SpeSection,
};
use crate::validation::{FieldError, MSG_REQUIRED};

/// The dataset a request is about.
///
/// The title is a snapshot of what the catalog called it when the request was made, so a later
/// rename there doesn't rewrite what was requested.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct DatasetRef {
    /// The dataset's IRI in the catalog.
    pub identifier: String,
    pub title: Option<String>,
}

/// Where a request is from the requester's side: still theirs to edit, or handed in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum RequestStatus {
    Draft,
    Submitted,
}

/// A whole request, as read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct Request {
    pub id: Uuid,
    /// Assigned by Dataverse (an autonumber), e.g. shown to the requester as their reference.
    pub ticket_number: Option<String>,
    pub status: RequestStatus,
    /// Health-RI's handling stage (e.g. pre-screening), written by staff in Dataverse and only
    /// ever read here. Free text: the stages are Health-RI's process, not ours to enumerate.
    pub stage: Option<String>,
    /// When Dataverse created it, as an RFC 3339 timestamp.
    pub created_on: Option<String>,
    pub dataset: Option<DatasetRef>,
    pub requestor: RequestorSection,
    pub project: ProjectSection,
    pub approvals: ApprovalsSection,
    pub spe: SpeSection,
    pub confirmation: ConfirmationSection,
    /// The documents attached so far.
    pub attachments: Vec<AttachmentInfo>,
    /// Everything still missing for it to be submitted, derived from the content above. Lets a
    /// client show which sections are done without repeating the server's rules.
    pub missing: Vec<FieldError>,
    /// Whether the caller may change it: its requester, while it is still a draft. Set by the
    /// handler from who is asking; the store always leaves it `false`.
    pub can_edit: bool,
}

/// One line of a list of requests.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct RequestSummary {
    pub id: Uuid,
    pub ticket_number: Option<String>,
    pub title: Option<String>,
    pub status: RequestStatus,
    pub stage: Option<String>,
    pub dataset_title: Option<String>,
    pub created_on: Option<String>,
}

impl Request {
    #[must_use]
    pub fn summary(&self) -> RequestSummary {
        RequestSummary {
            id: self.id,
            ticket_number: self.ticket_number.clone(),
            title: self.project.title.clone(),
            status: self.status,
            stage: self.stage.clone(),
            dataset_title: self
                .dataset
                .as_ref()
                .and_then(|dataset| dataset.title.clone()),
            created_on: self.created_on.clone(),
        }
    }

    /// This request as `can_edit` says the caller may treat it.
    #[must_use]
    pub fn for_caller(mut self, can_edit: bool) -> Self {
        self.can_edit = can_edit && self.status == RequestStatus::Draft;
        self
    }

    /// Everything still missing for the request to be submitted, section by section.
    #[must_use]
    pub fn check_complete(&self) -> Vec<FieldError> {
        let mut problems = Vec::new();
        if self
            .dataset
            .as_ref()
            .is_none_or(|dataset| dataset.identifier.trim().is_empty())
        {
            problems.push(FieldError {
                field: "dataset.identifier".to_owned(),
                message: MSG_REQUIRED.to_owned(),
            });
        }
        problems.extend(self.requestor.check_complete());
        problems.extend(self.project.check_complete());
        problems.extend(self.approvals.check_complete());
        problems.extend(self.spe.check_complete());
        problems.extend(self.confirmation.check_complete());
        problems
    }
}

/// A person known to Dataverse (a `contact`), the thing a request is owned by or assigned to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ContactId(pub Uuid);

/// A request together with who it belongs to: what authorization needs, and what the API never
/// shows.
#[derive(Debug, Clone)]
pub struct Case {
    /// The requester: Dataverse's `primarycontactid`.
    pub owner: Option<ContactId>,
    /// The provider it is assigned to, set by staff.
    pub reviewer: Option<ContactId>,
    pub request: Request,
}

/// One section's new content, ready to be saved.
#[derive(Debug, Clone)]
pub enum SectionUpdate {
    Requestor(RequestorSection),
    Project(ProjectSection),
    Approvals(ApprovalsSection),
    Spe(SpeSection),
    Confirmation(ConfirmationSection),
}
