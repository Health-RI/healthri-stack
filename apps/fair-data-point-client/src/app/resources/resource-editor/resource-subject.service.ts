import { Service } from '@angular/core';
import { PID_SCHEMES, type Pid, identify, pidSchemeLabel } from '@health-ri/pid';
import type { PropertyShape, PropertyValues } from '@health-ri/shacl-form';

/** The only resource type that is offered a persistent identifier for now (`dcat:Dataset`). */
const DCAT_DATASET = 'http://www.w3.org/ns/dcat#Dataset';

/** `dct:identifier`: where the identifier is also written, for schemas that ask for one. */
const DCT_IDENTIFIER = 'http://purl.org/dc/terms/identifier';

/** The scheme of an IRI assigned to a record that has no persistent identifier of its own. */
const ASSIGNED_IRI_SCHEME = 'urn:uuid:';

/** What the editor knows about the identifier a person typed, for showing and for saving. */
export interface PidEntry {
  /** The recognised identifier, or `null` when nothing valid was entered. */
  readonly pid: Pid | null;
  /** What the identifier is ("DOI", "ARK"), or `null` when nothing valid was entered. */
  readonly schemeLabel: string | null;
  /** Why the input cannot be used, or `null` when it is empty or valid. */
  readonly error: string | null;
}

const SUPPORTED_SCHEMES = PID_SCHEMES.map((info) => `${info.label} (${info.example})`).join(', ');

/**
 * Which IRI a new record is about. A dataset that already has a persistent identifier is
 * registered under it, so the identifier is the record's identity (and the server refuses a second
 * published record for it); anything else is given an IRI of its own, as before. This is the rule;
 * the editor only shows its result.
 */
@Service()
export class ResourceSubjectService {
  /** A fresh IRI for a record that has no identifier; minted once per record, not per change. */
  assign(): string {
    return `${ASSIGNED_IRI_SCHEME}${crypto.randomUUID()}`;
  }

  /** Whether a record of this type can be registered under an existing identifier. */
  acceptsPid(targetClass: string | null): boolean {
    return targetClass === DCAT_DATASET;
  }

  /** Reads what the person typed: empty is fine (an identifier is optional), anything else must be one. */
  readPid(input: string): PidEntry {
    if (input.trim() === '') {
      return { pid: null, schemeLabel: null, error: null };
    }
    const pid = identify(input);
    return pid === null
      ? {
          pid: null,
          schemeLabel: null,
          error: `This does not look like a persistent identifier. Supported: ${SUPPORTED_SCHEMES}. You can also paste the identifier's link.`,
        }
      : { pid, schemeLabel: pidSchemeLabel(pid.scheme), error: null };
  }

  /** The record's IRI: its identifier when one was entered, otherwise the one assigned to it. */
  subjectIri(entry: PidEntry, assignedIri: string): string {
    return entry.pid?.canonicalIri ?? assignedIri;
  }

  /**
   * The form's values with the identifier also entered as the record's `dct:identifier`, when the
   * schema has that field and the person left it empty. What they typed there is never replaced.
   */
  withPidIdentifier(
    values: PropertyValues,
    shapes: readonly PropertyShape[],
    entry: PidEntry,
  ): PropertyValues {
    if (entry.pid === null || !shapes.some((shape) => shape.path === DCT_IDENTIFIER)) {
      return values;
    }
    // eslint-disable-next-line security/detect-object-injection -- the key is the module's own constant, not input.
    const existing = values[DCT_IDENTIFIER] ?? [];
    return existing.some((value) => value.trim() !== '')
      ? values
      : { ...values, [DCT_IDENTIFIER]: [entry.pid.display] };
  }
}
