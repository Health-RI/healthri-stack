import type { PropertyShape } from '@health-ri/shacl-form';
import { EMPTY_FACET_SEARCH, setRange, toggleValue, withText } from './facet-search';
import { buildFacetPattern, buildFacetPreviewQuery } from './facet-sparql';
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

describe('the query a search previews', () => {
  const search = toggleValue(EMPTY_FACET_SEARCH, THEME, 'urn:a');

  it('previews the query scoped by label', () => {
    expect(buildFacetPreviewQuery(FIELDS, search, 'DCAT-AP')).toBe(
      '# Scoped to: DCAT-AP\nSELECT DISTINCT ?g WHERE { GRAPH ?g { ' +
        `?resource <${THEME}> ?m0 . VALUES ?m0 { <urn:a> } } }`,
    );
  });
});
