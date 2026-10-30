//! The one place that knows how a request is stored in Dataverse.
//!
//! It maps each section's fields onto Dataverse's table and columns; everything else in this
//! server speaks in [`crate::request`] and [`crate::sections`] types.
//!
//! # What is confirmed and what is not
//!
//! The column *names* and their kinds (text, yes/no, date, lookup, choice) come from the data
//! export in `docs/PowerPagesSprint4/incidents.csv`, so they are real. Three things are not
//! confirmed, and each is marked `UNCONFIRMED` below:
//!
//! - which integer means which variant of the choice enums (the values are real, the meaning is
//!   read off the form's wording),
//! - `CONTACT_SUBJECT`, a column that does not exist yet and has to be added to `contact`,
//! - `SUBMITTED`: which column marks a request as handed in (`gac_requestsubmitted` is the
//!   obvious one; staff's own use of it is not known).
//!
//! The lookups to an organisation and a country are not mapped at all yet: writing a custom
//! lookup needs its navigation-property name, which only the schema metadata gives.

use chrono::NaiveDate;
use serde_json::{Map, Value};
use uuid::Uuid;

use crate::attachment::{AttachmentInfo, AttachmentKind};
use crate::comment::Comment;
use crate::request::{Case, ContactId, DatasetRef, Request, RequestStatus, SectionUpdate};
use crate::sections::{
    ApprovalsSection, ConfirmationSection, DataKind, ProjectSection, Purpose, RequesterKind,
    RequestorSection, SpeSection,
};

pub const CASES: &str = "incidents";

// The conversation on a case: Dataverse portal comments (`adx_portalcomment`, an activity).
//
// UNCONFIRMED, all of it: the export names the relationship (`incident_adx_portalcomments`) but not
// the columns. These are the standard ones for an activity: the text in `description`, the
// author's name in `subject`, the case in `regardingobjectid` (written under the name that
// carries the target table, read back as `_regardingobjectid_value`) and a direction code. Confirm
// each against the schema metadata before this writes to a real environment.
pub const COMMENTS: &str = "adx_portalcomments";
pub const COMMENT_ID: &str = "adx_portalcommentid";
pub const COMMENT_TEXT: &str = "description";
pub const COMMENT_AUTHOR: &str = "subject";
pub const COMMENT_REGARDING_BIND: &str = "regardingobjectid_incident_adx_portalcomment";
pub const COMMENT_REGARDING: &str = "_regardingobjectid_value";
/// Which way a comment travels: from a portal user towards Health-RI staff is "incoming".
pub const COMMENT_DIRECTION: &str = "adx_portalcommentdirectioncode";
pub const COMMENT_DIRECTION_INCOMING: i64 = 1;
pub const COMMENT_COLUMNS: &[&str] = &[COMMENT_ID, COMMENT_TEXT, COMMENT_AUTHOR, CREATED_ON];
pub const CONTACTS: &str = "contacts";

pub const CASE_ID: &str = "incidentid";
pub const CONTACT_ID: &str = "contactid";
pub const TICKET_NUMBER: &str = "ticketnumber";
pub const CREATED_ON: &str = "createdon";
/// The lookup written when creating a case. System lookups bind by their lowercase name.
pub const OWNER_BIND: &str = "primarycontactid";
pub const OWNER: &str = "_primarycontactid_value";
pub const REVIEWER: &str = "_gacheal_applicationreviewerid_value";
/// UNCONFIRMED: see the module docs.
pub const SUBMITTED: &str = "gac_requestsubmitted";
/// Read-only here: Health-RI's handling stage.
pub const STAGE: &str = "gac_stage";

pub const DATASET_TITLE: &str = "gacheal_titleoftherequesteddataset";
pub const DATASET_IDENTIFIER: &str = "gacheal_datasetidentifier";

const REQUESTER_KIND: &str = "gacheal_organizationlegalentityorasanindividual";
const REQUESTER_KIND_OTHER: &str = "gacheal_requestaccesother";
const FIRST_NAME: &str = "gacheal_firstnamedatarequestor";
const LAST_NAME: &str = "gacheal_nameofthedatarequestor";
const EMAIL: &str = "gacheal_emailaddressofthedatarequestor";
const PHONE: &str = "gacheal_mobiletelephonenumberofthedatarequestor";
const RESPONSIBLE_PERSON: &str = "gacheal_responsibleperson";

const TITLE: &str = "title";
const PURPOSE: &str = "gacheal_purposeforwhichthedatawillbeused";
const PURPOSE_OF_PROJECT: &str = "gacheal_purposeoftheproject";
const DATASET_DESCRIPTION: &str = "gacheal_descriptionofthedataset";
const REQUIRED_VARIABLES: &str = "gacheal_describetherequiredvariables";
const DATA_KIND: &str = "gacheal_doyourequestanonymousdataorpseudonymousdata";
const LINKED: &str = "gacheal_thedatawillbelinkedtodatafromothersources";
const LINKING_METHOD: &str = "gacheal_owwillthedatafromdifferentsourcesbelinked";

const INSTITUTE_APPROVAL: &str = "gacheal_approvalwasgivenbymyinstituteorganization";
const ETHICS_APPROVAL: &str = "gacheal_approvalwasgivenbythelocalethicscommittee";
const NON_WMO: &str = "gacheal_nietwmoverklaring";
const RESEARCH_PROPOSAL: &str = "gacheal_oyouhavearesearchproposalplanthatoutlines";
const COHORT_SIZE: &str = "gacheal_sizeofthestudycohort";
const DATA_SUBJECTS: &str = "gacheal_descriptionofdatasubjects";
const TIME_PERIODS: &str = "gacheal_timeperiods";
const HAS_DMP: &str = "gacheal_doyouhavethedmp";
const PROJECT_NAME: &str = "gacheal_projectname";
const SUMMARY: &str = "gacheal_summaryofproject";
const DESIGN_METHODS: &str = "gacheal_designmethodsoftheproject";
const PROJECT_START: &str = "gacheal_whenistheprojectisexpectedtostart";
const PROJECT_END: &str = "gacheal_whenistheprojectisexpectedtobefinished";

const USE_HEALTH_RI_SPE: &str = "cr060_doyouwanttousethehealhrispe";
const ALTERNATIVE_SPE: &str = "cr060_alternativespe";
const WORKSPACE_REQUESTER: &str = "cr060_areyoualsotheworkspacerequester";

const OUTCOME_MEASURES: &str = "gacheal_describetheoutcomemeasuresstudyparameters";
const TERMS_ACCEPTED: &str = "cr060_iagreewiththetermsandconditions";
const INFORMATION_CORRECT: &str = "gacheal_confirmation";

/// The file columns, one per kind of attachment (they exist: their values are file ids in the data
/// export). Each also exposes its file's name as `<column>_name`.
const ATTACH_APPROVALS: &str = "gacheal_approvalsandstatementsattachment";
const ATTACH_APPROVALS_NAME: &str = "gacheal_approvalsandstatementsattachment_name";
const ATTACH_RESEARCH_PROPOSAL: &str = "gacheal_researchproposalplanattachment";
const ATTACH_RESEARCH_PROPOSAL_NAME: &str = "gacheal_researchproposalplanattachment_name";
const ATTACH_DMP: &str = "gacheal_datamanagementplandmpaattachment";
const ATTACH_DMP_NAME: &str = "gacheal_datamanagementplandmpaattachment_name";

/// UNCONFIRMED: a column that must be *added* to `contact` to hold the Keycloak subject. No
/// exported column does, and matching on email instead would trust an address nobody verified.
pub const CONTACT_SUBJECT: &str = "gacheal_keycloaksubject";
pub const CONTACT_LAST_NAME: &str = "lastname";
pub const CONTACT_EMAIL: &str = "emailaddress1";

/// Every column a read of a case asks for.
pub const CASE_COLUMNS: &[&str] = &[
    CASE_ID,
    TICKET_NUMBER,
    CREATED_ON,
    OWNER,
    REVIEWER,
    SUBMITTED,
    STAGE,
    DATASET_TITLE,
    DATASET_IDENTIFIER,
    REQUESTER_KIND,
    REQUESTER_KIND_OTHER,
    FIRST_NAME,
    LAST_NAME,
    EMAIL,
    PHONE,
    RESPONSIBLE_PERSON,
    TITLE,
    PURPOSE,
    PURPOSE_OF_PROJECT,
    DATASET_DESCRIPTION,
    REQUIRED_VARIABLES,
    DATA_KIND,
    LINKED,
    LINKING_METHOD,
    INSTITUTE_APPROVAL,
    ETHICS_APPROVAL,
    NON_WMO,
    RESEARCH_PROPOSAL,
    COHORT_SIZE,
    DATA_SUBJECTS,
    TIME_PERIODS,
    HAS_DMP,
    PROJECT_NAME,
    SUMMARY,
    DESIGN_METHODS,
    PROJECT_START,
    PROJECT_END,
    USE_HEALTH_RI_SPE,
    ALTERNATIVE_SPE,
    WORKSPACE_REQUESTER,
    OUTCOME_MEASURES,
    TERMS_ACCEPTED,
    INFORMATION_CORRECT,
    ATTACH_APPROVALS,
    ATTACH_APPROVALS_NAME,
    ATTACH_RESEARCH_PROPOSAL,
    ATTACH_RESEARCH_PROPOSAL_NAME,
    ATTACH_DMP,
    ATTACH_DMP_NAME,
];

/// The file column that holds a kind of attachment.
#[must_use]
pub const fn attachment_column(kind: AttachmentKind) -> &'static str {
    match kind {
        AttachmentKind::Approvals => ATTACH_APPROVALS,
        AttachmentKind::ResearchProposal => ATTACH_RESEARCH_PROPOSAL,
        AttachmentKind::Dmp => ATTACH_DMP,
    }
}

const ATTACHMENTS: [(AttachmentKind, &str, &str); 3] = [
    (
        AttachmentKind::Approvals,
        ATTACH_APPROVALS,
        ATTACH_APPROVALS_NAME,
    ),
    (
        AttachmentKind::ResearchProposal,
        ATTACH_RESEARCH_PROPOSAL,
        ATTACH_RESEARCH_PROPOSAL_NAME,
    ),
    (AttachmentKind::Dmp, ATTACH_DMP, ATTACH_DMP_NAME),
];

/// The attachments a stored case has: a kind is attached when its file column holds a file, and
/// shown by the name Dataverse keeps beside it.
fn read_attachments(record: &Map<String, Value>) -> Vec<AttachmentInfo> {
    ATTACHMENTS
        .iter()
        .filter(|(_, column, _)| record.get(*column).is_some_and(|value| !value.is_null()))
        .map(|(kind, _, name_column)| AttachmentInfo {
            kind: *kind,
            // A file whose name was never recorded (uploaded by staff, say) still shows up.
            file_name: read_text(record, name_column)
                .unwrap_or_else(|| ATTACHMENT_NAME_UNKNOWN.to_owned()),
        })
        .collect()
}

const ATTACHMENT_NAME_UNKNOWN: &str = "file";

/// UNCONFIRMED: the integer behind each choice is real (it is in the data export); which variant
/// it means is an assumption. Confirm against the option-set metadata, then delete this note.
mod option_values {
    pub const REQUESTER_LEGAL_ENTITY: i64 = 659_850_000;
    pub const REQUESTER_NATURAL_PERSON: i64 = 659_850_001;
    pub const REQUESTER_OTHER: i64 = 659_850_002;

    pub const PURPOSE_RESEARCH: i64 = 659_850_000;
    pub const PURPOSE_POLICY: i64 = 659_850_001;
    pub const PURPOSE_INNOVATION: i64 = 659_850_002;

    pub const DATA_ANONYMOUS: i64 = 803_130_000;
    pub const DATA_PSEUDONYMOUS: i64 = 803_130_001;
}
use option_values as value;

const fn requester_kind_value(kind: RequesterKind) -> i64 {
    match kind {
        RequesterKind::LegalEntity => value::REQUESTER_LEGAL_ENTITY,
        RequesterKind::NaturalPerson => value::REQUESTER_NATURAL_PERSON,
        RequesterKind::Other => value::REQUESTER_OTHER,
    }
}

const fn requester_kind_from(option: i64) -> Option<RequesterKind> {
    match option {
        value::REQUESTER_LEGAL_ENTITY => Some(RequesterKind::LegalEntity),
        value::REQUESTER_NATURAL_PERSON => Some(RequesterKind::NaturalPerson),
        value::REQUESTER_OTHER => Some(RequesterKind::Other),
        _ => None,
    }
}

const fn purpose_value(purpose: Purpose) -> i64 {
    match purpose {
        Purpose::Research => value::PURPOSE_RESEARCH,
        Purpose::Policy => value::PURPOSE_POLICY,
        Purpose::Innovation => value::PURPOSE_INNOVATION,
    }
}

const fn purpose_from(option: i64) -> Option<Purpose> {
    match option {
        value::PURPOSE_RESEARCH => Some(Purpose::Research),
        value::PURPOSE_POLICY => Some(Purpose::Policy),
        value::PURPOSE_INNOVATION => Some(Purpose::Innovation),
        _ => None,
    }
}

const fn data_kind_value(kind: DataKind) -> i64 {
    match kind {
        DataKind::Anonymous => value::DATA_ANONYMOUS,
        DataKind::Pseudonymous => value::DATA_PSEUDONYMOUS,
    }
}

const fn data_kind_from(option: i64) -> Option<DataKind> {
    match option {
        value::DATA_ANONYMOUS => Some(DataKind::Anonymous),
        value::DATA_PSEUDONYMOUS => Some(DataKind::Pseudonymous),
        _ => None,
    }
}

/// How a missing answer is written: Dataverse clears a column when sent `null`, so replacing a
/// whole section also clears the fields the requester left out.
fn text(value: Option<&String>) -> Value {
    value.map_or(Value::Null, |text| Value::String(text.clone()))
}

fn flag(value: Option<bool>) -> Value {
    value.map_or(Value::Null, Value::Bool)
}

fn date(value: Option<NaiveDate>) -> Value {
    value.map_or(Value::Null, |day| Value::String(day.to_string()))
}

fn choice<T: Copy>(value: Option<T>, to_option: fn(T) -> i64) -> Value {
    value.map_or(Value::Null, |chosen| Value::from(to_option(chosen)))
}

/// The columns a section writes, one per field.
#[must_use]
pub fn section_columns(update: &SectionUpdate) -> Map<String, Value> {
    let pairs: Vec<(&str, Value)> = match update {
        SectionUpdate::Requestor(s) => vec![
            (
                REQUESTER_KIND,
                choice(s.requester_kind, requester_kind_value),
            ),
            (REQUESTER_KIND_OTHER, text(s.requester_kind_other.as_ref())),
            (FIRST_NAME, text(s.first_name.as_ref())),
            (LAST_NAME, text(s.last_name.as_ref())),
            (EMAIL, text(s.email.as_ref())),
            (PHONE, text(s.phone.as_ref())),
            (RESPONSIBLE_PERSON, text(s.responsible_person.as_ref())),
        ],
        SectionUpdate::Project(s) => vec![
            (TITLE, text(s.title.as_ref())),
            (PURPOSE, choice(s.purpose, purpose_value)),
            (PURPOSE_OF_PROJECT, text(s.purpose_of_project.as_ref())),
            (DATASET_DESCRIPTION, text(s.dataset_description.as_ref())),
            (REQUIRED_VARIABLES, text(s.required_variables.as_ref())),
            (DATA_KIND, choice(s.data_kind, data_kind_value)),
            (LINKED, flag(s.linked_to_other_sources)),
            (LINKING_METHOD, text(s.linking_method.as_ref())),
        ],
        SectionUpdate::Approvals(s) => vec![
            (INSTITUTE_APPROVAL, flag(s.institute_approval)),
            (ETHICS_APPROVAL, flag(s.ethics_approval)),
            (NON_WMO, flag(s.non_wmo_declaration)),
            (RESEARCH_PROPOSAL, flag(s.has_research_proposal)),
            (COHORT_SIZE, text(s.cohort_size.as_ref())),
            (DATA_SUBJECTS, text(s.data_subjects.as_ref())),
            (TIME_PERIODS, text(s.time_periods.as_ref())),
            (HAS_DMP, flag(s.has_dmp)),
            (PROJECT_NAME, text(s.project_name.as_ref())),
            (SUMMARY, text(s.summary.as_ref())),
            (DESIGN_METHODS, text(s.design_methods.as_ref())),
            (PROJECT_START, date(s.project_start)),
            (PROJECT_END, date(s.project_end)),
        ],
        SectionUpdate::Spe(s) => vec![
            (USE_HEALTH_RI_SPE, flag(s.use_health_ri_spe)),
            (ALTERNATIVE_SPE, text(s.alternative_spe.as_ref())),
            (WORKSPACE_REQUESTER, flag(s.is_workspace_requester)),
        ],
        SectionUpdate::Confirmation(s) => vec![
            (OUTCOME_MEASURES, text(s.outcome_measures.as_ref())),
            (TERMS_ACCEPTED, flag(s.terms_accepted)),
            (INFORMATION_CORRECT, flag(s.information_correct)),
        ],
    };
    pairs
        .into_iter()
        .map(|(column, value)| (column.to_owned(), value))
        .collect()
}

/// What creating a case writes besides its owner.
#[must_use]
pub fn dataset_columns(dataset: &DatasetRef) -> Map<String, Value> {
    Map::from_iter([
        (
            DATASET_IDENTIFIER.to_owned(),
            Value::String(dataset.identifier.clone()),
        ),
        (DATASET_TITLE.to_owned(), text(dataset.title.as_ref())),
    ])
}

/// Reads a stored comment, or `None` for one with no id or no text.
#[must_use]
pub fn read_comment(record: &Value) -> Option<Comment> {
    let record = record.as_object()?;
    Some(Comment {
        id: read_uuid(record, COMMENT_ID)?,
        author: read_text(record, COMMENT_AUTHOR),
        text: read_text(record, COMMENT_TEXT)?,
        created_on: read_text(record, CREATED_ON),
    })
}

#[derive(Debug, thiserror::Error)]
pub enum ReadError {
    #[error("a stored case has no readable id")]
    MissingId,
}

fn read_text(record: &Map<String, Value>, column: &str) -> Option<String> {
    record.get(column)?.as_str().map(str::to_owned)
}

fn read_flag(record: &Map<String, Value>, column: &str) -> Option<bool> {
    record.get(column)?.as_bool()
}

fn read_uuid(record: &Map<String, Value>, column: &str) -> Option<Uuid> {
    Uuid::parse_str(record.get(column)?.as_str()?).ok()
}

/// A date column reads back as a timestamp (`2026-05-01T00:00:00Z`); the day is its first ten
/// characters.
fn read_date(record: &Map<String, Value>, column: &str) -> Option<NaiveDate> {
    let stamp = record.get(column)?.as_str()?;
    NaiveDate::parse_from_str(stamp.get(..10)?, "%Y-%m-%d").ok()
}

/// A choice this server does not know (someone added an option in Dataverse) reads as unset
/// rather than failing the whole case, and is logged by column only, never by value.
fn read_choice<T>(
    record: &Map<String, Value>,
    column: &str,
    from: fn(i64) -> Option<T>,
) -> Option<T> {
    let option = record.get(column)?.as_i64()?;
    let known = from(option);
    if known.is_none() {
        tracing::warn!(column, "a stored choice is not one this server knows");
    }
    known
}

/// Reads a stored case.
///
/// # Errors
///
/// [`ReadError::MissingId`] if the record has no usable primary key.
pub fn read_case(record: &Value) -> Result<Case, ReadError> {
    let record = record.as_object().ok_or(ReadError::MissingId)?;
    let id = read_uuid(record, CASE_ID).ok_or(ReadError::MissingId)?;

    let dataset = read_text(record, DATASET_IDENTIFIER).map(|identifier| DatasetRef {
        identifier,
        title: read_text(record, DATASET_TITLE),
    });
    let status = if read_flag(record, SUBMITTED) == Some(true) {
        RequestStatus::Submitted
    } else {
        RequestStatus::Draft
    };

    let mut request = Request {
        id,
        ticket_number: read_text(record, TICKET_NUMBER),
        status,
        stage: read_text(record, STAGE),
        created_on: read_text(record, CREATED_ON),
        dataset,
        requestor: RequestorSection {
            requester_kind: read_choice(record, REQUESTER_KIND, requester_kind_from),
            requester_kind_other: read_text(record, REQUESTER_KIND_OTHER),
            first_name: read_text(record, FIRST_NAME),
            last_name: read_text(record, LAST_NAME),
            email: read_text(record, EMAIL),
            phone: read_text(record, PHONE),
            responsible_person: read_text(record, RESPONSIBLE_PERSON),
        },
        project: ProjectSection {
            title: read_text(record, TITLE),
            purpose: read_choice(record, PURPOSE, purpose_from),
            purpose_of_project: read_text(record, PURPOSE_OF_PROJECT),
            dataset_description: read_text(record, DATASET_DESCRIPTION),
            required_variables: read_text(record, REQUIRED_VARIABLES),
            data_kind: read_choice(record, DATA_KIND, data_kind_from),
            linked_to_other_sources: read_flag(record, LINKED),
            linking_method: read_text(record, LINKING_METHOD),
        },
        approvals: ApprovalsSection {
            institute_approval: read_flag(record, INSTITUTE_APPROVAL),
            ethics_approval: read_flag(record, ETHICS_APPROVAL),
            non_wmo_declaration: read_flag(record, NON_WMO),
            has_research_proposal: read_flag(record, RESEARCH_PROPOSAL),
            cohort_size: read_text(record, COHORT_SIZE),
            data_subjects: read_text(record, DATA_SUBJECTS),
            time_periods: read_text(record, TIME_PERIODS),
            has_dmp: read_flag(record, HAS_DMP),
            project_name: read_text(record, PROJECT_NAME),
            summary: read_text(record, SUMMARY),
            design_methods: read_text(record, DESIGN_METHODS),
            project_start: read_date(record, PROJECT_START),
            project_end: read_date(record, PROJECT_END),
        },
        spe: SpeSection {
            use_health_ri_spe: read_flag(record, USE_HEALTH_RI_SPE),
            alternative_spe: read_text(record, ALTERNATIVE_SPE),
            is_workspace_requester: read_flag(record, WORKSPACE_REQUESTER),
        },
        confirmation: ConfirmationSection {
            outcome_measures: read_text(record, OUTCOME_MEASURES),
            terms_accepted: read_flag(record, TERMS_ACCEPTED),
            information_correct: read_flag(record, INFORMATION_CORRECT),
        },
        attachments: read_attachments(record),
        missing: Vec::new(),
        can_edit: false,
    };
    request.missing = request.check_complete();

    Ok(Case {
        owner: read_uuid(record, OWNER).map(ContactId),
        reviewer: read_uuid(record, REVIEWER).map(ContactId),
        request,
    })
}

#[cfg(test)]
// A failed unwrap is the failed assertion in a test.
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample_project() -> ProjectSection {
        ProjectSection {
            title: Some("A title".into()),
            purpose: Some(Purpose::Policy),
            purpose_of_project: Some("why".into()),
            dataset_description: Some("what".into()),
            required_variables: None,
            data_kind: Some(DataKind::Pseudonymous),
            linked_to_other_sources: Some(true),
            linking_method: Some("by id".into()),
        }
    }

    /// A stored record as Dataverse would return it, built from what a section writes.
    fn stored(updates: &[SectionUpdate]) -> Value {
        let mut record = Map::new();
        record.insert(CASE_ID.into(), json!(Uuid::new_v4().to_string()));
        for update in updates {
            record.extend(section_columns(update));
        }
        Value::Object(record)
    }

    #[test]
    fn a_section_reads_back_as_it_was_written() {
        let requestor = RequestorSection {
            requester_kind: Some(RequesterKind::Other),
            requester_kind_other: Some("a foundation".into()),
            first_name: Some("Ada".into()),
            last_name: Some("Lovelace".into()),
            email: Some("ada@example.org".into()),
            phone: Some("+31 6 12345678".into()),
            responsible_person: None,
        };
        let approvals = ApprovalsSection {
            institute_approval: Some(true),
            ethics_approval: Some(false),
            project_start: NaiveDate::from_ymd_opt(2026, 5, 1),
            project_end: NaiveDate::from_ymd_opt(2027, 5, 1),
            ..Default::default()
        };
        let spe = SpeSection {
            use_health_ri_spe: Some(false),
            alternative_spe: Some("our own".into()),
            is_workspace_requester: Some(true),
        };
        let confirmation = ConfirmationSection {
            outcome_measures: Some("mortality".into()),
            terms_accepted: Some(true),
            information_correct: Some(true),
        };
        let case = read_case(&stored(&[
            SectionUpdate::Requestor(requestor.clone()),
            SectionUpdate::Project(sample_project()),
            SectionUpdate::Approvals(approvals.clone()),
            SectionUpdate::Spe(spe.clone()),
            SectionUpdate::Confirmation(confirmation.clone()),
        ]))
        .unwrap();

        assert_eq!(case.request.requestor, requestor);
        assert_eq!(case.request.project, sample_project());
        assert_eq!(case.request.approvals, approvals);
        assert_eq!(case.request.spe, spe);
        assert_eq!(case.request.confirmation, confirmation);
    }

    #[test]
    fn leaving_a_field_out_writes_null_so_it_is_cleared() {
        let columns = section_columns(&SectionUpdate::Project(ProjectSection::default()));
        assert_eq!(columns.get(TITLE), Some(&Value::Null));
        assert_eq!(columns.get(PURPOSE), Some(&Value::Null));
        assert_eq!(columns.get(LINKED), Some(&Value::Null));
    }

    #[test]
    fn every_choice_maps_to_its_own_value_and_back() {
        for kind in [
            RequesterKind::LegalEntity,
            RequesterKind::NaturalPerson,
            RequesterKind::Other,
        ] {
            assert_eq!(requester_kind_from(requester_kind_value(kind)), Some(kind));
        }
        for purpose in [Purpose::Research, Purpose::Policy, Purpose::Innovation] {
            assert_eq!(purpose_from(purpose_value(purpose)), Some(purpose));
        }
        for kind in [DataKind::Anonymous, DataKind::Pseudonymous] {
            assert_eq!(data_kind_from(data_kind_value(kind)), Some(kind));
        }
    }

    #[test]
    fn an_option_this_server_does_not_know_reads_as_unset() {
        let mut record = stored(&[]);
        record
            .as_object_mut()
            .unwrap()
            .insert(PURPOSE.into(), json!(1));
        let case = read_case(&record).unwrap();
        assert_eq!(case.request.project.purpose, None);
    }

    #[test]
    fn every_column_a_section_writes_is_also_one_a_read_asks_for() {
        let updates = [
            SectionUpdate::Requestor(RequestorSection::default()),
            SectionUpdate::Project(ProjectSection::default()),
            SectionUpdate::Approvals(ApprovalsSection::default()),
            SectionUpdate::Spe(SpeSection::default()),
            SectionUpdate::Confirmation(ConfirmationSection::default()),
        ];
        for update in &updates {
            for column in section_columns(update).keys() {
                assert!(
                    CASE_COLUMNS.contains(&column.as_str()),
                    "{column} is written but never read back"
                );
            }
        }
    }

    #[test]
    fn a_submitted_flag_and_staff_columns_are_read_but_never_written() {
        let record = json!({
            CASE_ID: Uuid::new_v4().to_string(),
            SUBMITTED: true,
            STAGE: "Pre-Screening",
            TICKET_NUMBER: "CAS-1",
        });
        let case = read_case(&record).unwrap();
        assert_eq!(case.request.status, RequestStatus::Submitted);
        assert_eq!(case.request.stage.as_deref(), Some("Pre-Screening"));

        let all: Vec<_> = [
            SectionUpdate::Requestor(RequestorSection::default()),
            SectionUpdate::Project(ProjectSection::default()),
            SectionUpdate::Approvals(ApprovalsSection::default()),
            SectionUpdate::Spe(SpeSection::default()),
            SectionUpdate::Confirmation(ConfirmationSection::default()),
        ]
        .iter()
        .flat_map(|update| section_columns(update).keys().cloned().collect::<Vec<_>>())
        .collect();
        assert!(
            !all.iter()
                .any(|column| column == STAGE || column == SUBMITTED)
        );
    }

    #[test]
    fn a_record_without_an_id_is_an_error() {
        assert!(read_case(&json!({})).is_err());
        assert!(read_case(&json!("x")).is_err());
    }

    #[test]
    fn a_date_column_reads_from_a_timestamp() {
        let record = json!({
            CASE_ID: Uuid::new_v4().to_string(),
            PROJECT_START: "2026-05-01T00:00:00Z",
        });
        let case = read_case(&record).unwrap();
        assert_eq!(
            case.request.approvals.project_start,
            NaiveDate::from_ymd_opt(2026, 5, 1)
        );
    }
}
