import type { AuditAction, RecordKind } from './audit-log.model';

/** What each action is called on the page, in the order the filter lists them. */
export const ACTION_LABELS: Readonly<Record<AuditAction, string>> = {
  resource_created: 'Record created',
  resource_draft_created: 'Draft record created',
  resource_updated: 'Record updated',
  resource_published: 'Record published',
  resource_schema_linked: 'Record linked to a schema',
  resource_schema_unlinked: 'Record unlinked from a schema',
  schema_created: 'Schema created',
  schema_draft_created: 'Schema draft opened',
  schema_draft_updated: 'Schema draft updated',
  schema_draft_discarded: 'Schema draft discarded',
  schema_version_released: 'Schema version released',
};

/** What each kind of record is called on the page. */
export const RECORD_KIND_LABELS: Readonly<Record<RecordKind, string>> = {
  resource: 'Record',
  schema: 'Schema',
};

/** The route of each kind of record's own page. */
export const RECORD_ROUTES: Readonly<Record<RecordKind, string>> = {
  resource: '/resources',
  schema: '/schemas',
};

/** Whether `value` is one of the actions the log records. */
export function isAuditAction(value: string): value is AuditAction {
  return Object.hasOwn(ACTION_LABELS, value);
}

/** Whether `value` is one of the kinds of record the log is about. */
export function isRecordKind(value: string): value is RecordKind {
  return Object.hasOwn(RECORD_KIND_LABELS, value);
}

/**
 * A field's short name for the page: the last part of its IRI (`title` for `dct:title`). The full
 * IRI stays available as a tooltip.
 */
export function fieldLabel(iri: string): string {
  return (
    iri
      .split(/[#/]/)
      .filter((part) => part !== '')
      .at(-1) ?? iri
  );
}
