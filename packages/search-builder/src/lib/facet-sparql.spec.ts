import type { PropertyShape } from '@health-ri/shacl-form';
import { EMPTY_FACET_SEARCH, setRange, toggleValue, withText } from './facet-search';
import {
  buildFacetExecutableQuery,
  buildFacetPattern,
  buildFacetPreviewQuery,
  buildFacetValuesQuery,
  buildNumberBoundsQuery,
  buildUsedPredicatesQuery,
  parseFacetValues,
  parseNumberBounds,
  parseUsedPredicates,
} from './facet-sparql';
import type { FilterField } from './filter-field';

const XSD = 'http://www.w3.org/2001/XMLSchema#';
const TITLE = 'http://purl.org/dc/terms/title';
const THEME = 'http://www.w3.org/ns/dcat#theme';
const ISSUED = 'http://purl.org/dc/terms/issued';
const RECORDS = 'urn:records';

function field(path: string, overrides: Partial<PropertyShape> = {}): FilterField {
  const shape: PropertyShape = {
    path,
    name: null,
    datatype: null,
    nodeKind: null,
    in: null,
    minCount: null,
    maxCount: null,
    order: null,
    editor: null,
    ...overrides,
  };
  return {
    path,
    origins: [{ schemaId: 's', schemaLabel: 'S', shape }],
    representativeShape: shape,
    hasDatatypeConflict: false,
  };
}

const FIELDS = [
  field(TITLE),
  field(THEME, { nodeKind: 'IRI' }),
  field(ISSUED, { datatype: `${XSD}dateTime` }),
  field(RECORDS, { datatype: `${XSD}integer` }),
];

describe('buildFacetPattern', () => {
  it('is null for a search that filters on nothing', () => {
    expect(buildFacetPattern(FIELDS, withText(EMPTY_FACET_SEARCH, ' '))).toBeNull();
  });

  it('matches text in any literal value, ignoring case, escaped', () => {
    expect(buildFacetPattern(FIELDS, withText(EMPTY_FACET_SEARCH, 'Say "hi"'))).toBe(
      '?resource ?textProperty ?textValue . FILTER(isLiteral(?textValue) && ' +
        'CONTAINS(LCASE(STR(?textValue)), LCASE("Say \\"hi\\"")))',
    );
  });

  it('makes the values picked on a literal field alternatives, compared as text', () => {
    const search = toggleValue(toggleValue(EMPTY_FACET_SEARCH, TITLE, 'A'), TITLE, 'B "b"');

    expect(buildFacetPattern(FIELDS, search)).toBe(
      `?resource <${TITLE}> ?m0 . FILTER(STR(?m0) IN ("A", "B \\"b\\""))`,
    );
  });

  it('matches the IRIs picked on an IRI field, leaving out one that is not an IRI', () => {
    let search = toggleValue(EMPTY_FACET_SEARCH, THEME, 'urn:a');
    search = toggleValue(search, THEME, 'not an iri');
    search = toggleValue(search, THEME, 'urn:b');

    expect(buildFacetPattern(FIELDS, search)).toBe(
      `?resource <${THEME}> ?m0 . VALUES ?m0 { <urn:a> <urn:b> }`,
    );
  });

  it("compares a date range on the value's date, both ends included", () => {
    const search = setRange(EMPTY_FACET_SEARCH, ISSUED, '2024-01-01', '2024-12-31');

    expect(buildFacetPattern(FIELDS, search)).toBe(
      `?resource <${ISSUED}> ?m0 . FILTER(SUBSTR(STR(?m0), 1, 10) >= "2024-01-01" && ` +
        `SUBSTR(STR(?m0), 1, 10) <= "2024-12-31")`,
    );
  });

  it('compares a number range as numbers, with an open end', () => {
    const search = setRange(EMPTY_FACET_SEARCH, RECORDS, '', '100');

    expect(buildFacetPattern(FIELDS, search)).toBe(
      `?resource <${RECORDS}> ?m0 . FILTER(?m0 <= "100"^^<${XSD}decimal>)`,
    );
  });

  it('ands the text and every selection over one resource', () => {
    let search = withText(EMPTY_FACET_SEARCH, 'cohort');
    search = toggleValue(search, THEME, 'urn:a');
    search = setRange(search, RECORDS, '1', '');

    const pattern = buildFacetPattern(FIELDS, search) ?? '';

    expect(pattern).toContain('?textValue');
    expect(pattern).toContain('?m0');
    expect(pattern).toContain('?m1');
  });

  it('ignores what would break a query or does not fit the field', () => {
    let search = setRange(EMPTY_FACET_SEARCH, ISSUED, '01-01-2024', 'tomorrow');
    search = setRange(search, RECORDS, '1e3', '');
    search = toggleValue(search, 'urn:not-a-field', 'x');
    search = setRange(search, TITLE, '1', '2');
    search = toggleValue(search, ISSUED, '2024-01-01');

    expect(buildFacetPattern(FIELDS, search)).toBeNull();
  });
});

describe('the queries a search runs', () => {
  const search = toggleValue(EMPTY_FACET_SEARCH, THEME, 'urn:a');

  it('previews the query scoped by label', () => {
    expect(buildFacetPreviewQuery(FIELDS, search, 'DCAT-AP')).toBe(
      '# Scoped to: DCAT-AP\nSELECT DISTINCT ?g WHERE { GRAPH ?g { ' +
        `?resource <${THEME}> ?m0 . VALUES ?m0 { <urn:a> } } }`,
    );
  });

  it('scopes the executable query to the candidate graphs, and needs none without a filter or candidates', () => {
    expect(buildFacetExecutableQuery(['urn:g1', 'urn:g2'], FIELDS, search)).toBe(
      'SELECT DISTINCT ?g WHERE { VALUES ?g { <urn:g1> <urn:g2> } GRAPH ?g { ' +
        `?resource <${THEME}> ?m0 . VALUES ?m0 { <urn:a> } } }`,
    );
    expect(buildFacetExecutableQuery([], FIELDS, search)).toBeNull();
    expect(buildFacetExecutableQuery(['urn:g1'], FIELDS, EMPTY_FACET_SEARCH)).toBeNull();
  });
});

describe('what a facet offers', () => {
  it('asks for one more distinct value than the limit, as text, optionally narrowed', () => {
    expect(buildFacetValuesQuery(THEME, ' Can ', ['urn:g1'], 5)).toBe(
      'SELECT DISTINCT ?value WHERE { VALUES ?g { <urn:g1> } ' +
        `GRAPH ?g { ?resource <${THEME}> ?v } BIND(STR(?v) AS ?value) ` +
        'FILTER(CONTAINS(LCASE(?value), LCASE("Can"))) } ORDER BY ?value LIMIT 6',
    );
  });

  it('reads the values, and whether there were more than the limit', () => {
    const answer = (values: string[]) =>
      JSON.stringify({ results: { bindings: values.map((value) => ({ value: { value } })) } });

    expect(parseFacetValues(answer(['a', 'b']), 2)).toEqual({ values: ['a', 'b'], complete: true });
    expect(parseFacetValues(answer(['a', 'b', 'c']), 2)).toEqual({
      values: ['a', 'b'],
      complete: false,
    });
    expect(parseFacetValues('not json')).toEqual({ values: [], complete: true });
  });

  it("asks for and reads a number field's bounds", () => {
    expect(buildNumberBoundsQuery(RECORDS, ['urn:g1'])).toBe(
      'SELECT (MIN(?v) AS ?min) (MAX(?v) AS ?max) WHERE { VALUES ?g { <urn:g1> } ' +
        `GRAPH ?g { ?resource <${RECORDS}> ?v } FILTER(isNumeric(?v)) }`,
    );
    const bounds = JSON.stringify({
      results: { bindings: [{ min: { value: '16' }, max: { value: '72359' } }] },
    });
    expect(parseNumberBounds(bounds)).toEqual({ min: 16, max: 72359 });
    expect(parseNumberBounds(JSON.stringify({ results: { bindings: [{}] } }))).toBeNull();
  });
});

describe('which fields are in use', () => {
  it('asks which properties the candidate resources have, and reads them as a set', () => {
    expect(buildUsedPredicatesQuery(['urn:g1'])).toBe(
      'SELECT DISTINCT ?predicate WHERE { VALUES ?g { <urn:g1> } GRAPH ?g { ?resource ?predicate ?value } }',
    );
    const answer = JSON.stringify({
      results: { bindings: [{ predicate: { value: TITLE } }, { predicate: { value: THEME } }] },
    });
    expect(parseUsedPredicates(answer)).toEqual(new Set([TITLE, THEME]));
    expect(parseUsedPredicates('not json')).toEqual(new Set());
  });
});
