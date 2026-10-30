import type { components } from './api-types';

/**
 * The request DTOs, generated from `data-request-server`'s `OpenAPI` document (see
 * `core/api-types.ts`; regenerate with `pnpm nx run data-request-client:generate-types` after
 * changing a Rust struct). Nothing here is hand-written: each is an alias, so call sites keep
 * short local names.
 */
type Schemas = components['schemas'];

export type Request = Schemas['Request'];
export type RequestSummary = Schemas['RequestSummary'];
export type RequestStatus = Schemas['RequestStatus'];
export type DatasetRef = Schemas['DatasetRef'];
export type DatasetSummary = Schemas['DatasetSummary'];
export type AttachmentKind = Schemas['AttachmentKind'];
export type AttachmentInfo = Schemas['AttachmentInfo'];
export type Comment = Schemas['Comment'];
export type FieldError = Schemas['FieldError'];
export type ValidationErrorBody = Schemas['ValidationErrorBody'];

export type RequestorSection = Schemas['RequestorSection'];
export type ProjectSection = Schemas['ProjectSection'];
export type ApprovalsSection = Schemas['ApprovalsSection'];
export type SpeSection = Schemas['SpeSection'];
export type ConfirmationSection = Schemas['ConfirmationSection'];

export type RequesterKind = Schemas['RequesterKind'];
export type Purpose = Schemas['Purpose'];
export type DataKind = Schemas['DataKind'];
