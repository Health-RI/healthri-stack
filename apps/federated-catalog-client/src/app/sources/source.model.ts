import type { components } from '../core/api-types';

/** One connected source, as `federated-catalog-server` stores it. Generated — see `core/api-types.ts`. */
export type Source = components['schemas']['MetadataPointSource'];
/** `active` is optional on the wire (the server defaults it), but the form always sends it. */
export type SourcePayload = Required<components['schemas']['SourcePayload']>;
export type SourceKind = components['schemas']['SourceKind'];
export type SourceHealth = components['schemas']['SourceHealth'];

export const SourceKindLabel: Record<SourceKind, string> = {
  metadata_point: 'Metadata Point',
  federated_catalog: 'Federated catalog',
};

export const SourceHealthLabel: Record<SourceHealth, string> = {
  healthy: 'Healthy',
  timed_out: 'Timed out',
  failed: 'Unreachable',
};

/** The kinds a source can be, in the order the form offers them. */
export const SOURCE_KINDS: readonly SourceKind[] = ['metadata_point', 'federated_catalog'];
