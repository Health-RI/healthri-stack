import { FacetKind, deriveFacetWidget } from './facet-kind';
import type { FacetSearch, FacetSelection } from './facet-search';
import type { FilterField } from './filter-field';
import { escapeSparqlStringLiteral, sparqlIriTerm, sparqlTypedLiteral } from './sparql-value';

const XSD_DECIMAL = 'http://www.w3.org/2001/XMLSchema#decimal';
/** How many characters of a date or date-time value are its date: `YYYY-MM-DD`. */
const DATE_CHARS = 10;
const DEFAULT_VALUES_LIMIT = 50;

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
 * A read-only preview of the query a faceted search would run, scoped by label only (not the
 * resolved resource graphs, which take a REST round-trip the preview shouldn't need).
 */
export function buildFacetPreviewQuery(
  fields: readonly FilterField[],
  search: FacetSearch,
  scopeLabel: string,
): string {
  const pattern = buildFacetPattern(fields, search) ?? '?resource ?predicate ?value .';
  return `# Scoped to: ${scopeLabel}\nSELECT DISTINCT ?g WHERE { GRAPH ?g { ${pattern} } }`;
}

function graphValues(graphIris: readonly string[]): string {
  return graphIris.map((iri) => sparqlIriTerm(iri)).join(' ');
}

/**
 * The query run against a FAIR Data Point's `/api/search/sparql`, scoped to `resourceGraphIris`
 * (resolved ahead of time through the REST API's schema scoping), answering the matching graphs as
 * `?g`. `null` when the search filters on nothing or there are no candidates: no SPARQL is needed.
 */
export function buildFacetExecutableQuery(
  resourceGraphIris: readonly string[],
  fields: readonly FilterField[],
  search: FacetSearch,
): string | null {
  const pattern = buildFacetPattern(fields, search);
  if (pattern === null || resourceGraphIris.length === 0) {
    return null;
  }
  return `SELECT DISTINCT ?g WHERE { VALUES ?g { ${graphValues(resourceGraphIris)} } GRAPH ?g { ${pattern} } }`;
}

/**
 * The distinct values `fieldPath` has across `graphIris`, as text, sorted, optionally narrowed to
 * those containing `contains` (ignoring case): what a values facet offers to pick from. Asks for
 * one more than `limit`, so `parseFacetValues` can tell whether there are more.
 */
export function buildFacetValuesQuery(
  fieldPath: string,
  contains: string,
  graphIris: readonly string[],
  limit: number = DEFAULT_VALUES_LIMIT,
): string {
  const narrowed = contains.trim();
  const filter =
    narrowed === ''
      ? ''
      : ` FILTER(CONTAINS(LCASE(?value), LCASE("${escapeSparqlStringLiteral(narrowed)}")))`;
  return (
    `SELECT DISTINCT ?value WHERE { VALUES ?g { ${graphValues(graphIris)} } ` +
    `GRAPH ?g { ?resource ${sparqlIriTerm(fieldPath)} ?v } BIND(STR(?v) AS ?value)${filter} } ` +
    `ORDER BY ?value LIMIT ${limit + 1}`
  );
}

/** The smallest and largest number `fieldPath` has across `graphIris`, as `?min` and `?max`. */
export function buildNumberBoundsQuery(fieldPath: string, graphIris: readonly string[]): string {
  return (
    `SELECT (MIN(?v) AS ?min) (MAX(?v) AS ?max) WHERE { VALUES ?g { ${graphValues(graphIris)} } ` +
    `GRAPH ?g { ?resource ${sparqlIriTerm(fieldPath)} ?v } FILTER(isNumeric(?v)) }`
  );
}

/**
 * Which properties the resources in `graphIris` have values for, as `?predicate`: the fields a
 * facet can find something with (see `FilterField.inUse`).
 */
export function buildUsedPredicatesQuery(graphIris: readonly string[]): string {
  return (
    `SELECT DISTINCT ?predicate WHERE { VALUES ?g { ${graphValues(graphIris)} } ` +
    `GRAPH ?g { ?resource ?predicate ?value } }`
  );
}

interface SparqlBindings {
  results?: { bindings?: Partial<Record<string, { value: string }>>[] };
}

function bindingsOf(raw: string): Partial<Record<string, { value: string }>>[] {
  try {
    return (JSON.parse(raw) as SparqlBindings).results?.bindings ?? [];
  } catch {
    return [];
  }
}

/** What a values facet offers: the values, and whether that is all of them. */
export interface FacetValues {
  values: string[];
  complete: boolean;
}

/** Reads `buildFacetValuesQuery`'s answer, keeping at most `limit` values. */
export function parseFacetValues(raw: string, limit: number = DEFAULT_VALUES_LIMIT): FacetValues {
  const values = bindingsOf(raw)
    .map((binding) => binding['value']?.value)
    .filter((value) => value !== undefined);
  return { values: values.slice(0, limit), complete: values.length <= limit };
}

/** Reads `buildUsedPredicatesQuery`'s answer. */
export function parseUsedPredicates(raw: string): Set<string> {
  return new Set(
    bindingsOf(raw)
      .map((binding) => binding['predicate']?.value)
      .filter((value) => value !== undefined),
  );
}

/** The smallest and largest value of a number field. */
export interface NumberBounds {
  min: number;
  max: number;
}

/** Reads `buildNumberBoundsQuery`'s answer; `null` when the field has no numbers. */
export function parseNumberBounds(raw: string): NumberBounds | null {
  const [first] = bindingsOf(raw);
  const min = Number(first?.['min']?.value);
  const max = Number(first?.['max']?.value);
  return first?.['min'] === undefined || Number.isNaN(min) || Number.isNaN(max)
    ? null
    : { min, max };
}
