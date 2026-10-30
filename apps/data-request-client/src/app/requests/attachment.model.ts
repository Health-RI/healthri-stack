import type { AttachmentKind, Request } from '../core/request.model';

/** The documents a request can carry, in the order they are offered. */
export const ATTACHMENT_KINDS: readonly AttachmentKind[] = [
  'approvals',
  'research_proposal',
  'dmp',
];

export const ATTACHMENT_LABELS: Readonly<Record<AttachmentKind, string>> = {
  approvals: 'Approvals and statements',
  research_proposal: 'Research proposal plan',
  dmp: 'Data management plan (DMP)',
};

/**
 * The limits `data-request-server` enforces (`attachment.rs`), repeated here only so a bad choice is
 * refused before it is sent. The server is what decides: change both together.
 */
export const ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;
export const ATTACHMENT_MEDIA_TYPES: readonly string[] = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'application/vnd.oasis.opendocument.text',
  'text/plain',
];

export const ATTACHMENT_HINT = 'PDF, Word, OpenDocument or plain text, up to 25 MB.';

/** How far along one document's upload is: `progress` is 0 to 100 while it runs. */
export interface UploadState {
  readonly progress: number | null;
  readonly error: string | null;
}

/** What an upload reports as it goes. */
export type UploadUpdate =
  | { readonly kind: 'progress'; readonly percent: number }
  | { readonly kind: 'done'; readonly request: Request };
