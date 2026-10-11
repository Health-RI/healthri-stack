import type { PropertyShape } from '@health-ri/shacl-form';
import type { FilterField } from './filter-field';
import { FilterOperator } from './filter-operator';
import type { FilterRow } from './filter-row';
import { buildExecutableQuery, buildPreviewQuery } from './search-builder-query';

const XSD_STRING = 'http://www.w3.org/2001/XMLSchema#string';
const XSD_DATE = 'http://www.w3.org/2001/XMLSchema#date';
const XSD_BOOLEAN = 'http://www.w3.org/2001/XMLSchema#boolean';

function shapeOf(overrides: Partial<PropertyShape>): PropertyShape {
  return {
    path: 'urn:test:path',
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
}

function fieldOf(path: string, shapeOverrides: Partial<PropertyShape>): FilterField {
  return {
    path,
    origins: [],
    representativeShape: shapeOf({ path, ...shapeOverrides }),
    hasDatatypeConflict: false,
  };
}

function rowOf(overrides: Partial<FilterRow>): FilterRow {
  return { id: 'row-1', fieldPath: null, operator: null, value: '', valueTo: '', ...overrides };
}

describe('buildExecutableQuery', () => {
  const graphIris = ['urn:fair-data-point:resources:1'];

  it('returns null when no row is complete', () => {
    const field = fieldOf('urn:dct:title', { datatype: XSD_STRING });
    expect(buildExecutableQuery(graphIris, [field], [rowOf({})])).toBeNull();
  });

  it('returns null when there are no candidate resource graphs', () => {
    const field = fieldOf('urn:dct:title', { datatype: XSD_STRING });
    const row = rowOf({
      fieldPath: 'urn:dct:title',
      operator: FilterOperator.Contains,
      value: 'x',
    });
    expect(buildExecutableQuery([], [field], [row])).toBeNull();
  });

  it('builds a contains filter with escaped values for a text field', () => {
    const field = fieldOf('urn:dct:title', { datatype: XSD_STRING });
    const row = rowOf({
      fieldPath: 'urn:dct:title',
      operator: FilterOperator.Contains,
      value: 'say "hi"',
    });

    const query = buildExecutableQuery(graphIris, [field], [row]);

    expect(query).toContain('VALUES ?g { <urn:fair-data-point:resources:1> }');
    expect(query).toContain('?resource <urn:dct:title> ?v0 .');
    expect(query).toContain(String.raw`FILTER(CONTAINS(LCASE(STR(?v0)), LCASE("say \"hi\"")))`);
  });

  it('builds an exact-match triple for equals on a text field', () => {
    const field = fieldOf('urn:dct:title', { datatype: XSD_STRING });
    const row = rowOf({
      fieldPath: 'urn:dct:title',
      operator: FilterOperator.Equals,
      value: 'Exact Title',
    });

    expect(buildExecutableQuery(graphIris, [field], [row])).toContain(
      '?resource <urn:dct:title> "Exact Title" .',
    );
  });

  it('builds an IRI-valued triple for equals on a uri field', () => {
    const field = fieldOf('urn:dct:license', { nodeKind: 'IRI' });
    const row = rowOf({
      fieldPath: 'urn:dct:license',
      operator: FilterOperator.Equals,
      value: 'http://example.org/license',
    });

    expect(buildExecutableQuery(graphIris, [field], [row])).toContain(
      '?resource <urn:dct:license> <http://example.org/license> .',
    );
  });

  it('builds a typed-literal triple for is on a boolean field', () => {
    const field = fieldOf('urn:example:active', { datatype: XSD_BOOLEAN });
    const row = rowOf({
      fieldPath: 'urn:example:active',
      operator: FilterOperator.Is,
      value: 'true',
    });

    expect(buildExecutableQuery(graphIris, [field], [row])).toContain(
      `?resource <urn:example:active> "true"^^<${XSD_BOOLEAN}> .`,
    );
  });

  it.each([
    [FilterOperator.Before, '<'],
    [FilterOperator.After, '>'],
    [FilterOperator.Equals, '='],
  ])('builds a %s comparison for a date field', (operator, comparator) => {
    const field = fieldOf('urn:dct:created', { datatype: XSD_DATE });
    const row = rowOf({ fieldPath: 'urn:dct:created', operator, value: '2024-01-01' });

    expect(buildExecutableQuery(graphIris, [field], [row])).toContain(
      `FILTER(?v0 ${comparator} "2024-01-01"^^<${XSD_DATE}>)`,
    );
  });

  it('builds a range comparison for between on a date field', () => {
    const field = fieldOf('urn:dct:created', { datatype: XSD_DATE });
    const row = rowOf({
      fieldPath: 'urn:dct:created',
      operator: FilterOperator.Between,
      value: '2024-01-01',
      valueTo: '2024-12-31',
    });

    const query = buildExecutableQuery(graphIris, [field], [row]);
    expect(query).toContain(`?v0 >= "2024-01-01"^^<${XSD_DATE}>`);
    expect(query).toContain(`?v0 <= "2024-12-31"^^<${XSD_DATE}>`);
  });

  it('ignores a between row missing its second value', () => {
    const field = fieldOf('urn:dct:created', { datatype: XSD_DATE });
    const row = rowOf({
      fieldPath: 'urn:dct:created',
      operator: FilterOperator.Between,
      value: '2024-01-01',
      valueTo: '',
    });

    expect(buildExecutableQuery(graphIris, [field], [row])).toBeNull();
  });

  it('ANDs multiple complete rows on one shared ?resource subject', () => {
    const titleField = fieldOf('urn:dct:title', { datatype: XSD_STRING });
    const createdField = fieldOf('urn:dct:created', { datatype: XSD_DATE });
    const rows = [
      rowOf({ fieldPath: 'urn:dct:title', operator: FilterOperator.Contains, value: 'report' }),
      rowOf({
        id: 'row-2',
        fieldPath: 'urn:dct:created',
        operator: FilterOperator.After,
        value: '2024-01-01',
      }),
    ];

    const query = buildExecutableQuery(graphIris, [titleField, createdField], rows);

    expect(query).toContain('?resource <urn:dct:title> ?v0 .');
    expect(query).toContain('?resource <urn:dct:created> ?v1 .');
    expect(query).toMatch(
      /GRAPH \?g \{ .*\?resource <urn:dct:title>.*\?resource <urn:dct:created>.*\}/,
    );
  });

  it('skips an incomplete row while still applying a complete one', () => {
    const field = fieldOf('urn:dct:title', { datatype: XSD_STRING });
    const rows = [
      rowOf({ fieldPath: 'urn:dct:title', operator: FilterOperator.Equals, value: 'x' }),
      rowOf({ id: 'row-2' }),
    ];

    expect(buildExecutableQuery(graphIris, [field], rows)).toContain(
      '?resource <urn:dct:title> "x" .',
    );
  });
});

describe('buildPreviewQuery', () => {
  it('shows the scope label and a generic pattern when no row is complete', () => {
    const query = buildPreviewQuery([], [rowOf({})], 'DCAT-AP 2.1');
    expect(query).toContain('# Scoped to: DCAT-AP 2.1');
    expect(query).toContain('?resource ?predicate ?value .');
  });

  it('has no VALUES clause, unlike the executable query', () => {
    const field = fieldOf('urn:dct:title', { datatype: XSD_STRING });
    const row = rowOf({ fieldPath: 'urn:dct:title', operator: FilterOperator.Equals, value: 'x' });

    expect(buildPreviewQuery([field], [row], 'DCAT-AP 2.1')).not.toContain('VALUES');
  });
});
