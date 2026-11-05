import type {
  ApprovalsSection,
  ConfirmationSection,
  ProjectSection,
  RequestorSection,
  SpeSection,
} from '../core/request.model';
import type { SectionContent, SectionId } from './section.model';

/**
 * The wording of every question, by section and field. One catalogue read by both the form (which
 * labels its controls from it) and the read-only summary (which labels each answer), so the two
 * can't drift, and typed against the server's own section DTOs so a field added in Rust is a
 * compile error here until it has a question.
 */
export const REQUESTOR_QUESTIONS: Readonly<Record<keyof RequestorSection, string>> = {
  requester_kind:
    'Are you requesting access on behalf of an organisation (legal entity), or as an individual (natural person)?',
  requester_kind_other: 'If other, please specify',
  first_name: 'First name of the data requestor',
  last_name: 'Last name of the data requestor',
  email: 'Email address of the data requestor',
  phone: 'Mobile or telephone number of the data requestor',
  responsible_person: 'If on behalf of an organisation: who is the delegated responsible person?',
};

export const PROJECT_QUESTIONS: Readonly<Record<keyof ProjectSection, string>> = {
  title: 'Request title',
  purpose: 'Purpose for which the data will be used',
  purpose_of_project: 'Purpose of the project',
  dataset_description: 'Description of the dataset',
  required_variables: 'Describe the required variables',
  data_kind: 'Do you request anonymous or pseudonymous data?',
  linked_to_other_sources: 'Will the data be linked to data from other sources?',
  linking_method: 'How will the data from different sources be linked?',
};

export const APPROVALS_QUESTIONS: Readonly<Record<keyof ApprovalsSection, string>> = {
  institute_approval: 'Was approval given by your institute or organisation?',
  ethics_approval: 'Was approval given by the local ethics committee?',
  non_wmo_declaration: 'Do you have a non-WMO declaration?',
  has_research_proposal: 'Do you have a research proposal plan that outlines the research project?',
  cohort_size: 'Size of the study cohort',
  data_subjects: 'Description of the data subjects (inclusion and exclusion criteria)',
  time_periods: 'For which time periods will the datasets be extracted?',
  has_dmp: 'Do you have a data management plan (DMP)?',
  project_name: 'Project name',
  summary: 'Summary of the project',
  design_methods: 'Design and methods of the project',
  project_start: 'Expected start of the project',
  project_end: 'Expected end of the project',
};

export const SPE_QUESTIONS: Readonly<Record<keyof SpeSection, string>> = {
  use_health_ri_spe: 'Do you want to use the Health-RI secure processing environment (SPE)?',
  alternative_spe: 'Which other secure processing environment will you use?',
  is_workspace_requester: 'Are you also the workspace requester?',
};

export const CONFIRMATION_QUESTIONS: Readonly<Record<keyof ConfirmationSection, string>> = {
  outcome_measures: 'Describe the outcome measures and study parameters',
  terms_accepted: 'I agree with the terms and conditions',
  information_correct: 'I confirm that the information I have provided is correct',
};

export const QUESTIONS: {
  readonly [S in SectionId]: Readonly<Record<keyof SectionContent[S], string>>;
} = {
  requestor: REQUESTOR_QUESTIONS,
  project: PROJECT_QUESTIONS,
  approvals: APPROVALS_QUESTIONS,
  spe: SPE_QUESTIONS,
  confirmation: CONFIRMATION_QUESTIONS,
};
