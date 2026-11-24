import type { components } from '../../core/api-types';

/**
 * The audit log's shapes, generated from `fair-data-point-server`'s `OpenAPI` document (see
 * `core/api-types.ts`; regenerate with `pnpm nx run fair-data-point-client:generate-types`).
 */
export type AuditEntry = components['schemas']['AuditEntry'];
export type AuditLogPage = components['schemas']['AuditLogPage'];
export type AuditAction = components['schemas']['AuditAction'];
export type RecordKind = components['schemas']['RecordKind'];
export type Outcome = components['schemas']['Outcome'];
