import { Service } from '@angular/core';
import type { ResourceViolation } from './validation-report.model';

const XSD = 'http://www.w3.org/2001/XMLSchema#';

/** What a value of each datatype looks like to a person, as the end of "must be …". */
const DATATYPE_WORDS: Readonly<Record<string, string>> = {
  [`${XSD}integer`]: 'a whole number',
  [`${XSD}int`]: 'a whole number',
  [`${XSD}long`]: 'a whole number',
  [`${XSD}nonNegativeInteger`]: 'a whole number, zero or more',
  [`${XSD}positiveInteger`]: 'a whole number, one or more',
  [`${XSD}decimal`]: 'a number',
  [`${XSD}double`]: 'a number',
  [`${XSD}float`]: 'a number',
  [`${XSD}boolean`]: 'yes or no',
  [`${XSD}date`]: 'a date, written year-month-day',
  [`${XSD}dateTime`]: 'a date and time',
  [`${XSD}gYear`]: 'a year',
  [`${XSD}anyURI`]: 'a web address',
  [`${XSD}string`]: 'text',
};

const MIN_COUNT = /^MinCount\((\d+)\) not satisfied/;
const MAX_COUNT = /^MaxCount\((\d+)\) not satisfied/;
const MIN_LENGTH = /^MinLength\((\d+)\) not satisfied/;
const MAX_LENGTH = /^MaxLength\((\d+)\) not satisfied/;
const BOUND = /^(Min|Max)(Inclusive|Exclusive)\("?([^"^)]+)/;
const DATATYPE = /^Expected Datatype: <([^>]+)>/;
const NODE_KIND = /^NodeKind constraint not satisfied\. Expected node kind: (\w+)/;
const IN_CONSTRAINT = /^In constraint not satisfied/;
const PATTERN = /^Pattern\(.*\) not satisfied/;
const CLASS_CONSTRAINT = /^Class constraint not satisfied for class (\S+)/;

function localName(iri: string): string {
  return iri.slice(Math.max(iri.lastIndexOf('#'), iri.lastIndexOf('/'), iri.lastIndexOf(':')) + 1);
}

function times(count: number): string {
  return count === 1 ? 'one value' : `${String(count)} values`;
}

/**
 * Says what a SHACL violation means in plain words, for the person filling a form in: the
 * validator's own messages ("MinCount(1) not satisfied") name a constraint, not what to do about
 * it. A message in a form this does not know is shown as it came, after the field's name, so nothing
 * is hidden.
 */
@Service()
export class ViolationTextService {
  /**
   * What to call a field when only its property IRI is known: `contactPoint` becomes "Contact
   * point". A form that has the schema's own name for the field should use that instead.
   */
  fieldName(path: string | null | undefined): string {
    if (!path) {
      return 'This record';
    }
    const words = localName(path)
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')
      .toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
  }

  /** `fieldName` is what the form calls the field the violation is about. */
  describe(violation: ResourceViolation, fieldName: string): string {
    const message = violation.message ?? '';

    const minCount = MIN_COUNT.exec(message);
    if (minCount) {
      const count = Number(minCount[1]);
      return count <= 1
        ? `${fieldName} is required: add a value.`
        : `${fieldName} needs at least ${times(count)}.`;
    }
    const maxCount = MAX_COUNT.exec(message);
    if (maxCount) {
      return `${fieldName} takes at most ${times(Number(maxCount[1]))}: remove the extra ones.`;
    }
    const datatype = DATATYPE.exec(message);
    if (datatype) {
      const iri = datatype[1] ?? '';
      // eslint-disable-next-line security/detect-object-injection -- `iri` only indexes a fixed lookup table; a miss falls back to its local name.
      const words = DATATYPE_WORDS[iri] ?? `a value of type ${localName(iri)}`;
      return `${fieldName} must be ${words}.`;
    }
    const nodeKind = NODE_KIND.exec(message);
    if (nodeKind) {
      return nodeKind[1]?.toLowerCase().startsWith('iri')
        ? `${fieldName} must be a web address, starting with https://.`
        : `${fieldName} is not the kind of value this schema expects.`;
    }
    if (IN_CONSTRAINT.test(message)) {
      return `${fieldName} must be one of the offered choices.`;
    }
    if (PATTERN.test(message)) {
      return `${fieldName} is not in the expected format.`;
    }
    const minLength = MIN_LENGTH.exec(message);
    if (minLength) {
      return `${fieldName} must be at least ${minLength[1] ?? ''} characters long.`;
    }
    const maxLength = MAX_LENGTH.exec(message);
    if (maxLength) {
      return `${fieldName} must be at most ${maxLength[1] ?? ''} characters long.`;
    }
    const bound = BOUND.exec(message);
    if (bound) {
      const [, side, kind, limit] = bound;
      const words =
        side === 'Min'
          ? kind === 'Inclusive'
            ? 'at least'
            : 'more than'
          : kind === 'Inclusive'
            ? 'at most'
            : 'less than';
      return `${fieldName} must be ${words} ${limit ?? ''}.`;
    }
    const klass = CLASS_CONSTRAINT.exec(message);
    if (klass) {
      return `${fieldName} must refer to a record of type ${localName(klass[1] ?? '')}.`;
    }
    return message.length > 0
      ? `${fieldName}: ${message}`
      : `${fieldName} does not meet the schema.`;
  }
}
