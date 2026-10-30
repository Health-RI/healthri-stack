//! Who may do what to a request.
//!
//! There is no role here: a person relates to a *request*, as its
//! requester or as the provider it is assigned to, and one person can be both on different
//! requests. That follows the repo's rule that policy lives next to the resource it protects and
//! never as a named role on `Principal`.

use crate::request::{Case, ContactId};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Relation {
    Requester,
    Provider,
}

/// How `contact` relates to `case`, or `None` if they may not know it exists. A requester who is
/// also its provider is treated as the requester, the one allowed to change it.
#[must_use]
pub fn relation(contact: ContactId, case: &Case) -> Option<Relation> {
    if case.owner == Some(contact) {
        Some(Relation::Requester)
    } else if case.reviewer == Some(contact) {
        Some(Relation::Provider)
    } else {
        None
    }
}

impl Relation {
    /// Only the requester edits, and only while it is still a draft (checked by the caller).
    #[must_use]
    pub const fn may_edit(self) -> bool {
        matches!(self, Self::Requester)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::request::{Request, RequestStatus};
    use crate::sections::{
        ApprovalsSection, ConfirmationSection, ProjectSection, RequestorSection, SpeSection,
    };
    use uuid::Uuid;

    fn case(owner: Option<ContactId>, reviewer: Option<ContactId>) -> Case {
        Case {
            owner,
            reviewer,
            request: Request {
                id: Uuid::nil(),
                ticket_number: None,
                status: RequestStatus::Draft,
                stage: None,
                created_on: None,
                dataset: None,
                requestor: RequestorSection::default(),
                project: ProjectSection::default(),
                approvals: ApprovalsSection::default(),
                spe: SpeSection::default(),
                confirmation: ConfirmationSection::default(),
                attachments: Vec::new(),
                missing: Vec::new(),
                can_edit: false,
            },
        }
    }

    const ALICE: ContactId = ContactId(Uuid::from_u128(1));
    const BOB: ContactId = ContactId(Uuid::from_u128(2));

    #[test]
    fn the_owner_is_the_requester_and_the_reviewer_the_provider() {
        let case = case(Some(ALICE), Some(BOB));
        assert_eq!(relation(ALICE, &case), Some(Relation::Requester));
        assert_eq!(relation(BOB, &case), Some(Relation::Provider));
    }

    #[test]
    fn a_stranger_has_no_relation() {
        assert_eq!(relation(BOB, &case(Some(ALICE), None)), None);
    }

    #[test]
    fn a_case_with_no_owner_belongs_to_nobody() {
        assert_eq!(relation(ALICE, &case(None, None)), None);
    }

    #[test]
    fn someone_who_is_both_is_the_requester() {
        assert_eq!(
            relation(ALICE, &case(Some(ALICE), Some(ALICE))),
            Some(Relation::Requester)
        );
    }

    #[test]
    fn only_a_requester_may_edit() {
        assert!(Relation::Requester.may_edit());
        assert!(!Relation::Provider.may_edit());
    }
}
