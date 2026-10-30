//! The request, split into the sections a requester fills in one at a time.
//!
//! Each section is its own DTO, saved on its own with `PUT` and replaced as a whole (a field left
//! out is cleared), so the stepper in the client is only one way to present them. Every field is
//! optional because a draft is saved half-filled; [`check_format`](RequestorSection::check_format)
//! says whether what is there is well-formed, and
//! [`check_complete`](RequestorSection::check_complete) whether everything required is, which is
//! what submitting needs.
//!
//! # The choice enums are provisional
//!
//! Dataverse stores these answers as integers whose labels this repo has not seen. The *values*
//! are real (read from the data export); which value means which variant below is an
//! **assumption** read off the form's wording. They are named so the API is usable now, and the
//! assumption lives in one place, `schema.rs`, to be confirmed against the environment's
//! option-set metadata before anything is written to a real one. Until then, treat the variant
//! names and their order as unconfirmed.

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::validation::{FieldError, LONG_TEXT_MAX_CHARS, Problems, SHORT_TEXT_MAX_CHARS};

/// Who is asking. PROVISIONAL (see the module docs).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum RequesterKind {
    LegalEntity,
    NaturalPerson,
    Other,
}

/// What the data will be used for. PROVISIONAL, and the weakest guess of the three: the form text
/// gives no labels at all, only that there are three.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Purpose {
    Research,
    Policy,
    Innovation,
}

/// Whether the data can be traced to a person. PROVISIONAL (see the module docs).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum DataKind {
    Anonymous,
    Pseudonymous,
}

/// Step 1: who is asking.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(default, deny_unknown_fields)]
pub struct RequestorSection {
    pub requester_kind: Option<RequesterKind>,
    /// Required when `requester_kind` is `other`.
    pub requester_kind_other: Option<String>,
    pub first_name: Option<String>,
    pub last_name: Option<String>,
    pub email: Option<String>,
    pub phone: Option<String>,
    /// The person responsible when asking on behalf of an organisation: a PI, a head of department.
    pub responsible_person: Option<String>,
}

/// Step 2: what the project is and which data it needs.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(default, deny_unknown_fields)]
pub struct ProjectSection {
    pub title: Option<String>,
    pub purpose: Option<Purpose>,
    pub purpose_of_project: Option<String>,
    pub dataset_description: Option<String>,
    pub required_variables: Option<String>,
    pub data_kind: Option<DataKind>,
    pub linked_to_other_sources: Option<bool>,
    /// Required when `linked_to_other_sources` is true.
    pub linking_method: Option<String>,
}

/// Step 3: approvals, plans and statements. The files themselves are uploaded separately.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(default, deny_unknown_fields)]
pub struct ApprovalsSection {
    pub institute_approval: Option<bool>,
    pub ethics_approval: Option<bool>,
    pub non_wmo_declaration: Option<bool>,
    pub has_research_proposal: Option<bool>,
    pub cohort_size: Option<String>,
    pub data_subjects: Option<String>,
    pub time_periods: Option<String>,
    pub has_dmp: Option<bool>,
    pub project_name: Option<String>,
    pub summary: Option<String>,
    pub design_methods: Option<String>,
    pub project_start: Option<NaiveDate>,
    pub project_end: Option<NaiveDate>,
}

/// The secure processing environment (SPE) the data will be analysed in.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(default, deny_unknown_fields)]
pub struct SpeSection {
    pub use_health_ri_spe: Option<bool>,
    /// Required when `use_health_ri_spe` is false.
    pub alternative_spe: Option<String>,
    pub is_workspace_requester: Option<bool>,
}

/// Step 4: scientific quality, terms, and confirmation.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(default, deny_unknown_fields)]
pub struct ConfirmationSection {
    pub outcome_measures: Option<String>,
    pub terms_accepted: Option<bool>,
    pub information_correct: Option<bool>,
}

fn short(problems: &mut Problems, field: &str, value: Option<&String>) {
    problems.max_chars(field, value.map(String::as_str), SHORT_TEXT_MAX_CHARS);
}

fn long(problems: &mut Problems, field: &str, value: Option<&String>) {
    problems.max_chars(field, value.map(String::as_str), LONG_TEXT_MAX_CHARS);
}

fn text(value: Option<&String>) -> Option<&str> {
    value.map(String::as_str)
}

impl RequestorSection {
    const NAME: &'static str = "requestor";

    /// Is what is filled in well-formed? Safe to run on a draft.
    #[must_use]
    pub fn check_format(&self) -> Vec<FieldError> {
        let mut problems = Problems::new(Self::NAME);
        short(
            &mut problems,
            "requester_kind_other",
            self.requester_kind_other.as_ref(),
        );
        short(&mut problems, "first_name", self.first_name.as_ref());
        short(&mut problems, "last_name", self.last_name.as_ref());
        short(
            &mut problems,
            "responsible_person",
            self.responsible_person.as_ref(),
        );
        problems.email("email", text(self.email.as_ref()));
        problems.phone("phone", text(self.phone.as_ref()));
        problems.into_vec()
    }

    /// Is everything required here? Run on submit.
    #[must_use]
    pub fn check_complete(&self) -> Vec<FieldError> {
        let mut problems = Problems::new(Self::NAME);
        problems.required("requester_kind", &self.requester_kind);
        if self.requester_kind == Some(RequesterKind::Other) {
            problems.required_text(
                "requester_kind_other",
                text(self.requester_kind_other.as_ref()),
            );
        }
        problems.into_vec()
    }
}

impl ProjectSection {
    const NAME: &'static str = "project";

    #[must_use]
    pub fn check_format(&self) -> Vec<FieldError> {
        let mut problems = Problems::new(Self::NAME);
        short(&mut problems, "title", self.title.as_ref());
        long(
            &mut problems,
            "purpose_of_project",
            self.purpose_of_project.as_ref(),
        );
        long(
            &mut problems,
            "dataset_description",
            self.dataset_description.as_ref(),
        );
        long(
            &mut problems,
            "required_variables",
            self.required_variables.as_ref(),
        );
        long(
            &mut problems,
            "linking_method",
            self.linking_method.as_ref(),
        );
        problems.into_vec()
    }

    #[must_use]
    pub fn check_complete(&self) -> Vec<FieldError> {
        let mut problems = Problems::new(Self::NAME);
        problems.required_text("title", text(self.title.as_ref()));
        problems.required("purpose", &self.purpose);
        problems.required_text("purpose_of_project", text(self.purpose_of_project.as_ref()));
        problems.required_text(
            "dataset_description",
            text(self.dataset_description.as_ref()),
        );
        problems.required("data_kind", &self.data_kind);
        problems.required("linked_to_other_sources", &self.linked_to_other_sources);
        if self.linked_to_other_sources == Some(true) {
            problems.required_text("linking_method", text(self.linking_method.as_ref()));
        }
        problems.into_vec()
    }
}

impl ApprovalsSection {
    const NAME: &'static str = "approvals";

    #[must_use]
    pub fn check_format(&self) -> Vec<FieldError> {
        let mut problems = Problems::new(Self::NAME);
        short(&mut problems, "cohort_size", self.cohort_size.as_ref());
        short(&mut problems, "project_name", self.project_name.as_ref());
        long(&mut problems, "data_subjects", self.data_subjects.as_ref());
        long(&mut problems, "time_periods", self.time_periods.as_ref());
        long(&mut problems, "summary", self.summary.as_ref());
        long(
            &mut problems,
            "design_methods",
            self.design_methods.as_ref(),
        );
        problems.end_not_before_start("project_end", self.project_start, self.project_end);
        problems.into_vec()
    }

    #[must_use]
    pub fn check_complete(&self) -> Vec<FieldError> {
        let mut problems = Problems::new(Self::NAME);
        problems.required("institute_approval", &self.institute_approval);
        problems.required("ethics_approval", &self.ethics_approval);
        problems.required("has_research_proposal", &self.has_research_proposal);
        problems.required("has_dmp", &self.has_dmp);
        problems.into_vec()
    }
}

impl SpeSection {
    const NAME: &'static str = "spe";

    #[must_use]
    pub fn check_format(&self) -> Vec<FieldError> {
        let mut problems = Problems::new(Self::NAME);
        short(
            &mut problems,
            "alternative_spe",
            self.alternative_spe.as_ref(),
        );
        problems.into_vec()
    }

    #[must_use]
    pub fn check_complete(&self) -> Vec<FieldError> {
        let mut problems = Problems::new(Self::NAME);
        problems.required("use_health_ri_spe", &self.use_health_ri_spe);
        if self.use_health_ri_spe == Some(false) {
            problems.required_text("alternative_spe", text(self.alternative_spe.as_ref()));
        }
        problems.into_vec()
    }
}

impl ConfirmationSection {
    const NAME: &'static str = "confirmation";

    #[must_use]
    pub fn check_format(&self) -> Vec<FieldError> {
        let mut problems = Problems::new(Self::NAME);
        long(
            &mut problems,
            "outcome_measures",
            self.outcome_measures.as_ref(),
        );
        problems.into_vec()
    }

    #[must_use]
    pub fn check_complete(&self) -> Vec<FieldError> {
        let mut problems = Problems::new(Self::NAME);
        problems.required_text("outcome_measures", text(self.outcome_measures.as_ref()));
        problems.required_true("terms_accepted", self.terms_accepted);
        problems.required_true("information_correct", self.information_correct);
        problems.into_vec()
    }
}

#[cfg(test)]
// A failed unwrap is the failed assertion in a test.
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn fields(problems: &[FieldError]) -> Vec<&str> {
        problems.iter().map(|p| p.field.as_str()).collect()
    }

    #[test]
    fn an_empty_draft_is_well_formed_but_not_complete() {
        assert!(RequestorSection::default().check_format().is_empty());
        assert_eq!(
            fields(&RequestorSection::default().check_complete()),
            ["requestor.requester_kind"]
        );
    }

    #[test]
    fn other_needs_its_explanation_but_the_other_kinds_do_not() {
        let other = RequestorSection {
            requester_kind: Some(RequesterKind::Other),
            ..Default::default()
        };
        assert_eq!(
            fields(&other.check_complete()),
            ["requestor.requester_kind_other"]
        );

        let person = RequestorSection {
            requester_kind: Some(RequesterKind::NaturalPerson),
            ..Default::default()
        };
        assert!(person.check_complete().is_empty());
    }

    #[test]
    fn contact_details_are_checked_when_present() {
        let section = RequestorSection {
            email: Some("not-an-email".into()),
            phone: Some("0612345678".into()),
            ..Default::default()
        };
        assert_eq!(
            fields(&section.check_format()),
            ["requestor.email", "requestor.phone"]
        );
    }

    #[test]
    fn linking_needs_a_method_only_when_data_is_linked() {
        let base = ProjectSection {
            title: Some("T".into()),
            purpose: Some(Purpose::Research),
            purpose_of_project: Some("P".into()),
            dataset_description: Some("D".into()),
            data_kind: Some(DataKind::Anonymous),
            ..Default::default()
        };
        let unanswered = base.clone();
        assert_eq!(
            fields(&unanswered.check_complete()),
            ["project.linked_to_other_sources"]
        );

        let not_linked = ProjectSection {
            linked_to_other_sources: Some(false),
            ..base.clone()
        };
        assert!(not_linked.check_complete().is_empty());

        let linked = ProjectSection {
            linked_to_other_sources: Some(true),
            ..base
        };
        assert_eq!(fields(&linked.check_complete()), ["project.linking_method"]);
    }

    #[test]
    fn an_alternative_spe_is_needed_only_when_not_using_the_health_ri_one() {
        let health_ri = SpeSection {
            use_health_ri_spe: Some(true),
            ..Default::default()
        };
        assert!(health_ri.check_complete().is_empty());
        let other = SpeSection {
            use_health_ri_spe: Some(false),
            ..Default::default()
        };
        assert_eq!(fields(&other.check_complete()), ["spe.alternative_spe"]);
    }

    #[test]
    fn confirming_means_true_not_merely_answered() {
        let declined = ConfirmationSection {
            outcome_measures: Some("x".into()),
            terms_accepted: Some(true),
            information_correct: Some(false),
        };
        assert_eq!(
            fields(&declined.check_complete()),
            ["confirmation.information_correct"]
        );
    }

    #[test]
    fn approvals_are_answered_not_necessarily_yes() {
        let answered = ApprovalsSection {
            institute_approval: Some(false),
            ethics_approval: Some(false),
            has_research_proposal: Some(false),
            has_dmp: Some(false),
            ..Default::default()
        };
        assert!(answered.check_complete().is_empty());
    }

    #[test]
    fn a_body_with_an_unknown_field_is_rejected_rather_than_ignored() {
        let result = serde_json::from_str::<ProjectSection>(r#"{"titel":"typo"}"#);
        assert!(result.is_err());
    }

    #[test]
    fn a_field_left_out_of_a_body_is_simply_unset() {
        let section: ProjectSection = serde_json::from_str(r#"{"title":"T"}"#).unwrap();
        assert_eq!(section.title.as_deref(), Some("T"));
        assert_eq!(section.purpose, None);
    }
}
