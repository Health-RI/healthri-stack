import type { components } from '../core/api-types';

/**
 * Mirrors `DraftSummary`'s wire shape (see `fair-data-point-server`'s `schema_drafts.rs`),
 * generated from the server's `OpenAPI` document — see `core/api-types.ts`. The open draft's
 * `shacl_document` isn't part of this summary (same as `MetadataSchemaSummary`) — fetch it via
 * `SchemaService.getDraft`'s content-negotiated Turtle body instead.
 */
export type DraftSummary = components['schemas']['DraftSummary'];

/**
 * Mirrors `DraftRequest`'s wire shape (see `fair-data-point-server`'s `schema_drafts.rs`) — the
 * body of both opening a new draft and saving changes to an existing one.
 */
export type DraftRequest = components['schemas']['DraftRequest'];

/** One open draft in the curators' list of drafts, from `GET /metadata-schemas/drafts`. */
export type DraftListItem = components['schemas']['DraftListItem'];

/** One page of the open drafts. */
export type DraftPage = components['schemas']['DraftPage'];
