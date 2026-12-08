import type { FieldError, Request } from '../core/request.model';

/** A draft request with nothing filled in, for specs; override whatever the spec cares about. */
export function aRequest(overrides: Partial<Request> = {}): Request {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    ticket_number: 'CAS-00001',
    status: 'draft',
    stage: null,
    created_on: '2026-10-30T14:03:11Z',
    dataset: { identifier: 'https://metadata-point.example/dataset/1', title: 'Cohort data' },
    requestor: {
      requester_kind: null,
      requester_kind_other: null,
      first_name: null,
      last_name: null,
      email: null,
      phone: null,
      responsible_person: null,
    },
    project: {
      title: null,
      purpose: null,
      purpose_of_project: null,
      dataset_description: null,
      required_variables: null,
      data_kind: null,
      linked_to_other_sources: null,
      linking_method: null,
    },
    approvals: {
      institute_approval: null,
      ethics_approval: null,
      non_wmo_declaration: null,
      has_research_proposal: null,
      cohort_size: null,
      data_subjects: null,
      time_periods: null,
      has_dmp: null,
      project_name: null,
      summary: null,
      design_methods: null,
      project_start: null,
      project_end: null,
    },
    spe: { use_health_ri_spe: null, alternative_spe: null, is_workspace_requester: null },
    confirmation: { outcome_measures: null, terms_accepted: null, information_correct: null },
    attachments: [],
    missing: [],
    can_edit: true,
    ...overrides,
  };
}

export function problem(field: string, message = 'This field is required.'): FieldError {
  return { field, message };
}
