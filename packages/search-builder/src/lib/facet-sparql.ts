import { FacetKind, deriveFacetWidget } from './facet-kind';
import type { FacetSearch, FacetSelection } from './facet-search';
import type { FilterField } from './filter-field';
import { escapeSparqlStringLiteral, sparqlIriTerm, sparqlTypedLiteral } from './sparql-value';

const XSD_DECIMAL = 'http://www.w3.org/2001/XMLSchema#decimal';
/** How many characters of a date or date-time value are its date: `YYYY-MM-DD`. */
const DATE_CHARS = 10;

/** A calendar date, `YYYY-MM-DD`. */
const DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const DIGITS = /^\d*$/;

/** Whether `text` is an `xsd:decimal` lexical form: an optional sign, digits, an optional fraction. */
function isDecimal(text: string): boolean {
  const unsigned = text.startsWith('+') || text.startsWith('-') ? text.slice(1) : text;
  const [whole, fraction = '', ...rest] = unsigned.split('.');
  return (
    rest.length === 0 &&
    (whole !== '' || fraction !== '') &&
    DIGITS.test(whole) &&
    DIGITS.test(fraction)
  );
}

function isAbsoluteIri(value: string): boolean {
  try {
    sparqlIriTerm(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * One selection's triple pattern and condition on `variable`, or `null` when it has nothing valid
 * to filter by. The same rules `federated-catalog-server`'s `compile.rs` applies to a catalog
 * search, so a FAIR Data Point's own search and a catalog's agree on what matches:
 * - values are alternatives, compared as text (so a language tag or datatype doesn't stop a
 *   match), or as IRIs for an IRI field;
 * - a range includes both ends; a date range compares the date part of the value (a date field may
 *   hold dates or date-times, which SPARQL won't always compare with each other), a number range
 *   compares numbers.
 *
 * A selection read from a URL can hold anything, so a value that isn't valid for its field (not an
 * IRI, a date or a number where one is needed) is left out instead of producing a broken query.
 */
function selectionPattern(
  field: FilterField,
  selection: FacetSelection,
  variable: string,
): string | null {
  const shape = field.representativeShape;
  const widget = deriveFacetWidget(shape);
  const triple = `?resource ${sparqlIriTerm(field.path)} ${variable} .`;

  if (selection.kind === FacetKind.Values) {
    const values = selection.values.filter((value) => value.trim() !== '');
    if (shape.nodeKind === 'IRI') {
      const iris = values.filter(isAbsoluteIri);
      return iris.length === 0
        ? null
        : `${triple} VALUES ${variable} { ${iris.map(sparqlIriTerm).join(' ')} }`;
    }
    const literals = values.map((value) => `"${escapeSparqlStringLiteral(value)}"`);
    return literals.length === 0
      ? null
      : `${triple} FILTER(STR(${variable}) IN (${literals.join(', ')}))`;
  }

  const isDate = widget === 'date';
  const valid = (bound: string): boolean => (isDate ? DATE_PATTERN.test(bound) : isDecimal(bound));
  const term = (bound: string): string =>
    isDate ? `"${bound}"` : sparqlTypedLiteral(bound, XSD_DECIMAL);
  const compared = isDate ? `SUBSTR(STR(${variable}), 1, ${DATE_CHARS})` : variable;
  const conditions = [
    valid(selection.from) ? `${compared} >= ${term(selection.from)}` : null,
    valid(selection.to) ? `${compared} <= ${term(selection.to)}` : null,
  ].filter((condition) => condition !== null);
  return conditions.length === 0 ? null : `${triple} FILTER(${conditions.join(' && ')})`;
}

/**
 * The graph pattern a faceted search compiles to, over one shared `?resource` (so the text and
 * every selection must all match), or `null` when the search filters on nothing. A selection
 * whose field isn't among `fields` (e.g. from a URL saved with other schemas selected) or whose
 * kind doesn't fit the field is ignored.
 */
export function buildFacetPattern(
  fields: readonly FilterField[],
  search: FacetSearch,
): string | null {
  const fieldsByPath = new Map(fields.map((field) => [field.path, field]));
  const patterns: string[] = [];
  const text = search.text.trim();
  if (text !== '') {
    patterns.push(
      `?resource ?textProperty ?textValue . FILTER(isLiteral(?textValue) && ` +
        `CONTAINS(LCASE(STR(?textValue)), LCASE("${escapeSparqlStringLiteral(text)}")))`,
    );
  }
  search.selections.forEach((selection, index) => {
    const field = fieldsByPath.get(selection.fieldPath);
    if (field === undefined) {
      return;
    }
    const expected = deriveFacetWidget(field.representativeShape);
    const isRangeField = expected === 'date' || expected === 'number';
    if (isRangeField !== (selection.kind === FacetKind.Range)) {
      return;
    }
    const pattern = selectionPattern(field, selection, `?m${index}`);
    if (pattern !== null) {
      patterns.push(pattern);
    }
  });
  return patterns.length === 0 ? null : patterns.join(' ');
}

/**
 * A read-only preview of the query a faceted search amounts to, scoped by label only. The server
 * runs a catalogue's field filters itself (see `fair-data-point-server`'s `resource_facets.rs`);
 * this is the equivalent query a person can copy into the SPARQL page and change.
 */
export function buildFacetPreviewQuery(
  fields: readonly FilterField[],
  search: FacetSearch,
  scopeLabel: string,
): string {
  const pattern = buildFacetPattern(fields, search) ?? '?resource ?predicate ?value .';
  return `# Scoped to: ${scopeLabel}\nSELECT DISTINCT ?g WHERE { GRAPH ?g { ${pattern} } }`;
}

/** What a values facet offers: the values, and whether that is all of them. */
export interface FacetValues {
  values: string[];
  complete: boolean;
}

/** The smallest and largest value of a number field. */
export interface NumberBounds {
  min: number;
  max: number;
}
