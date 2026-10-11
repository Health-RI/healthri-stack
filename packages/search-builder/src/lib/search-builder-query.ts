import { deriveWidget } from '@health-ri/shacl-form';
import type { FilterField } from './filter-field';
import { FilterOperator } from './filter-operator';
import type { FilterRow } from './filter-row';
import { escapeSparqlStringLiteral, sparqlIriTerm, sparqlTypedLiteral } from './sparql-value';

const XSD_BOOLEAN = 'http://www.w3.org/2001/XMLSchema#boolean';
const XSD_DATE = 'http://www.w3.org/2001/XMLSchema#date';

interface RowPattern {
  triple: string;
  filter: string | null;
}

/**
 * Builds one row's triple pattern (+ optional `FILTER`), dispatching on the field's widget kind
 * (from `deriveWidget`, the same mapping the value-input UI uses) so the generated SPARQL always
 * matches what the user was actually shown. Returns `null` for an operator that doesn't apply to
 * that widget — callers only ever request a valid combination via `OPERATORS_BY_WIDGET`, so this
 * is a defensive fallback, not an expected path.
 */
function buildRowPattern(field: FilterField, row: FilterRow, varName: string): RowPattern | null {
  const shape = field.representativeShape;
  const pathTerm = sparqlIriTerm(field.path);

  switch (deriveWidget(shape)) {
    case 'date': {
      const literal = (value: string): string =>
        sparqlTypedLiteral(value, shape.datatype ?? XSD_DATE);
      const comparison: Partial<Record<FilterOperator, string>> = {
        [FilterOperator.Before]: `${varName} < ${literal(row.value)}`,
        [FilterOperator.After]: `${varName} > ${literal(row.value)}`,
        [FilterOperator.Equals]: `${varName} = ${literal(row.value)}`,
        [FilterOperator.Between]: `${varName} >= ${literal(row.value)} && ${varName} <= ${literal(row.valueTo)}`,
      };
      const filter = row.operator === null ? undefined : comparison[row.operator];
      return filter === undefined ? null : { triple: `?resource ${pathTerm} ${varName} .`, filter };
    }
    case 'boolean':
      return {
        triple: `?resource ${pathTerm} ${sparqlTypedLiteral(String(row.value === 'true'), XSD_BOOLEAN)} .`,
        filter: null,
      };
    case 'uri':
    case 'select':
      if (row.operator !== FilterOperator.Equals) {
        return null;
      }
      return shape.nodeKind === 'IRI'
        ? { triple: `?resource ${pathTerm} ${sparqlIriTerm(row.value)} .`, filter: null }
        : {
            triple: `?resource ${pathTerm} "${escapeSparqlStringLiteral(row.value)}" .`,
            filter: null,
          };
    default:
      if (row.operator === FilterOperator.Equals) {
        return {
          triple: `?resource ${pathTerm} "${escapeSparqlStringLiteral(row.value)}" .`,
          filter: null,
        };
      }
      if (row.operator === FilterOperator.Contains) {
        return {
          triple: `?resource ${pathTerm} ${varName} .`,
          filter: `CONTAINS(LCASE(STR(${varName})), LCASE("${escapeSparqlStringLiteral(row.value)}"))`,
        };
      }
      return null;
  }
}

function isRowComplete(row: FilterRow): boolean {
  if (row.fieldPath === null || row.operator === null || row.value.trim() === '') {
    return false;
  }
  return row.operator !== FilterOperator.Between || row.valueTo.trim() !== '';
}

/**
 * Combines every complete row's triple pattern into one shared `?resource` subject — AND-across-
 * rows falls out of plain SPARQL basic-graph-pattern conjunction, no explicit "AND" needed.
 * `null` when no row is complete yet (nothing to filter on).
 */
function buildFilterPattern(
  fields: readonly FilterField[],
  rows: readonly FilterRow[],
): string | null {
  const fieldsByPath = new Map(fields.map((field) => [field.path, field]));
  const patterns: RowPattern[] = [];
  let variableIndex = 0;
  for (const row of rows) {
    if (!isRowComplete(row)) {
      continue;
    }
    const field = row.fieldPath === null ? undefined : fieldsByPath.get(row.fieldPath);
    if (field === undefined) {
      continue;
    }
    const pattern = buildRowPattern(field, row, `?v${variableIndex}`);
    if (pattern !== null) {
      patterns.push(pattern);
      variableIndex += 1;
    }
  }

  if (patterns.length === 0) {
    return null;
  }
  const triples = patterns.map((pattern) => pattern.triple).join(' ');
  const filters = patterns
    .filter((pattern) => pattern.filter !== null)
    .map((pattern) => `FILTER(${pattern.filter})`)
    .join(' ');
  return [triples, filters].filter((part) => part !== '').join(' ');
}

/**
 * A read-only preview of the query the current filter rows would produce, scoped by label only
 * (not resolved `VALUES ?g {...}` graph IRIs, since that requires a REST round-trip the preview
 * shouldn't need) — safe to recompute on every keystroke.
 */
export function buildPreviewQuery(
  fields: readonly FilterField[],
  rows: readonly FilterRow[],
  scopeLabel: string,
): string {
  const pattern = buildFilterPattern(fields, rows) ?? '?resource ?predicate ?value .';
  return `# Scoped to: ${scopeLabel}\nSELECT DISTINCT ?g WHERE { GRAPH ?g { ${pattern} } }`;
}

/**
 * The query actually run against `/api/search/sparql`, scoped to `resourceGraphIris` (resolved
 * ahead of time via the REST-side schema scoping — see this package's README). `null` when there
 * are no complete rows or no candidate resources, meaning no SPARQL call is needed at all.
 */
export function buildExecutableQuery(
  resourceGraphIris: readonly string[],
  fields: readonly FilterField[],
  rows: readonly FilterRow[],
): string | null {
  const pattern = buildFilterPattern(fields, rows);
  if (pattern === null || resourceGraphIris.length === 0) {
    return null;
  }
  const values = resourceGraphIris.map((iri) => sparqlIriTerm(iri)).join(' ');
  return `SELECT DISTINCT ?g WHERE { VALUES ?g { ${values} } GRAPH ?g { ${pattern} } }`;
}
