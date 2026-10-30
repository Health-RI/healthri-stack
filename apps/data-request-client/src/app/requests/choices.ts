import type { RadioOption } from '@health-ri/ui';
import type { DataKind, Purpose, RequesterKind } from '../core/request.model';

/**
 * The words for the server's choice values. PROVISIONAL, like the enums themselves (see
 * `data-request-server`'s `sections.rs`): the variants are the server's best reading of the form,
 * and these labels follow them. Both change together once the real option labels are known.
 */
export const REQUESTER_KIND_OPTIONS: readonly (RadioOption & { value: RequesterKind })[] = [
  { value: 'legal_entity', label: 'On behalf of an organisation (legal entity)' },
  { value: 'natural_person', label: 'As an individual (natural person)' },
  { value: 'other', label: 'Other' },
];

export const PURPOSE_OPTIONS: readonly (RadioOption & { value: Purpose })[] = [
  { value: 'research', label: 'Scientific research' },
  { value: 'policy', label: 'Policy' },
  { value: 'innovation', label: 'Innovation' },
];

export const DATA_KIND_OPTIONS: readonly (RadioOption & { value: DataKind })[] = [
  { value: 'anonymous', label: 'Anonymous data' },
  { value: 'pseudonymous', label: 'Pseudonymous data' },
];

/** The word for a stored value, or a dash while nothing is chosen. */
export function optionLabel(options: readonly RadioOption[], value: string | null): string {
  return options.find((option) => option.value === value)?.label ?? NOT_ANSWERED;
}

export const NOT_ANSWERED = '—';
export const YES = 'Yes';
export const NO = 'No';

/** The option whose value is `value`, typed as one of `options`' own values, or `null` for none. */
export function chosen<T extends string>(
  options: readonly { readonly value: T }[],
  value: string,
): T | null {
  return options.find((option) => option.value === value)?.value ?? null;
}
