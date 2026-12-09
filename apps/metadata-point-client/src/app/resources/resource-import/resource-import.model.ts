import type { components } from '../../core/api-types';

/** What a file would create, before anything is saved - see `resource_import.rs`. */
export type ImportPlan = components['schemas']['ImportPlan'];

/** How many records a text holds - see `ResourceImportApi.outline`. */
export type ImportOutline = components['schemas']['ImportOutline'];

/** One record the file holds, and where it stands. */
export type PlannedRecord = components['schemas']['PlannedRecord'];

/** How one record stands before importing: ready, invalid, no schema, or already in the Metadata Point. */
export type RecordStatus = components['schemas']['RecordStatus'];

/** One schema a record was checked against. */
export type SchemaCheck = components['schemas']['SchemaCheck'];

/** How many parts of one class travel with a record. */
export type PartCount = components['schemas']['PartCount'];

/** What the person chose for one record when importing. */
export type ImportChoice = components['schemas']['ImportChoice'];

/** The body of the import request. */
export type ImportRequest = components['schemas']['ImportRequest'];

/** What happened to each chosen record. */
export type ImportResult = components['schemas']['ImportResult'];

/** What happened to one record. */
export type RecordOutcome = components['schemas']['RecordOutcome'];

/** How a record's import ended. */
export type OutcomeKind = components['schemas']['OutcomeKind'];

/** How much of an import was removed again, and how much stayed. */
export type DiscardResult = components['schemas']['DiscardResult'];
