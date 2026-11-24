import { Service } from '@angular/core';
import { identify, pidSchemeLabel } from '@health-ri/pid';
import type { ResourceView, ViewRow, ViewValue } from '@health-ri/shacl-form';

/** The `dct:` and `dcat:` properties a reader looks for first, as the record's own IRIs. */
const DCT = 'http://purl.org/dc/terms/';
const DCAT = 'http://www.w3.org/ns/dcat#';

/** One thing a reader wants to know about a record, with what the record says, if anything. */
export interface KeyFact {
  readonly label: string;
  /** Empty when the record does not say. */
  readonly values: readonly ViewValue[];
  /** Whether the fact is shown even when the record is silent, so a gap is visible as one. */
  readonly required: boolean;
}

interface KeyFactDefinition {
  readonly label: string;
  readonly path: string;
  readonly required: boolean;
}

/**
 * What a person deciding whether to use a dataset needs at a glance, in the order they ask it:
 * may I use it, how do I get it, who stands behind it, when did it last change. Licence and
 * access are always shown, as "Not stated" when the record has none: that is itself the answer.
 */
const KEY_FACTS: readonly KeyFactDefinition[] = [
  { label: 'Licence', path: `${DCT}license`, required: true },
  { label: 'Access', path: `${DCT}accessRights`, required: true },
  { label: 'How to get it', path: `${DCAT}landingPage`, required: false },
  { label: 'Publisher', path: `${DCT}publisher`, required: false },
  { label: 'Contact', path: `${DCAT}contactPoint`, required: false },
  { label: 'Published', path: `${DCT}issued`, required: false },
  { label: 'Last changed', path: `${DCT}modified`, required: false },
];

/** What the overview says in place of a fact the record does not give. */
export const NOT_STATED = 'Not stated';

const valuesAt = (rows: readonly ViewRow[], path: string): readonly ViewValue[] =>
  rows.find((row) => row.path === path)?.values ?? [];

/**
 * Reads the key facts out of a record's labelled view: the ones it gives, and the always-shown
 * ones it does not. Works without a schema, since it looks at properties, not at shapes.
 */
@Service()
export class KeyFactsService {
  /**
   * `subjectIri` is the record's own IRI. When it is a persistent identifier (a record registered
   * under an existing one) the identifier comes first, labelled with its scheme and linking to where
   * it resolves; any other IRI is not a fact a reader needs.
   */
  of(view: ResourceView, subjectIri: string | null = null): KeyFact[] {
    const facts = KEY_FACTS.map(({ label, path, required }) => ({
      label,
      values: valuesAt(view.rows, path),
      required,
    })).filter((fact) => fact.required || fact.values.length > 0);
    const pid = subjectIri === null ? null : identify(subjectIri);
    return pid === null
      ? facts
      : [
          {
            label: pidSchemeLabel(pid.scheme),
            values: [{ text: pid.display, iri: pid.resolverUrl, details: [], nested: false }],
            required: true,
          },
          ...facts,
        ];
  }
}
