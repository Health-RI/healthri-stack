import type {
  ApprovalsSection,
  ConfirmationSection,
  ProjectSection,
  RequestorSection,
  SpeSection,
} from '../core/request.model';

/**
 * The sections of a request, which are also the last URL segment of the endpoint that saves each
 * (`PUT /api/requests/{id}/<section>`), so the values below are protocol, not just labels.
 */
export const SectionId = {
  requestor: 'requestor',
  project: 'project',
  approvals: 'approvals',
  spe: 'spe',
  confirmation: 'confirmation',
} as const;
export type SectionId = (typeof SectionId)[keyof typeof SectionId];

/** The order the form walks through them. */
export const SECTION_ORDER: readonly SectionId[] = [
  SectionId.requestor,
  SectionId.project,
  SectionId.approvals,
  SectionId.spe,
  SectionId.confirmation,
];

export const SECTION_LABELS: Readonly<Record<SectionId, string>> = {
  requestor: 'Requestor',
  project: 'Project and dataset',
  approvals: 'Approvals and plans',
  spe: 'Processing environment',
  confirmation: 'Confirmation',
};

/** Messages by field within one section; a field with no message has no entry. */
export type StepErrors = Readonly<Record<string, string | undefined>>;

/** What each section holds, by section id. */
export interface SectionContent {
  requestor: RequestorSection;
  project: ProjectSection;
  approvals: ApprovalsSection;
  spe: SpeSection;
  confirmation: ConfirmationSection;
}

/** The words a screen reader gets for each stepper state. */
export const STEP_STATE_LABELS = {
  current: 'current step',
  complete: 'complete',
  incomplete: 'not complete',
  error: 'has problems',
} as const;
