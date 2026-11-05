import type { PropertyShape } from '@health-ri/shacl-form';
import { fieldLabel, rankFacetFields, shortIri, splitFacetFields } from './facet-fields';
import type { FilterField } from './filter-field';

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

/** A field declared by one schema per entry in `declarations`. */
function field(path: string, ...declarations: Partial<PropertyShape>[]): FilterField {
  const origins = (declarations.length === 0 ? [{}] : declarations).map((overrides, index) => ({
    schemaId: `schema-${index}`,
    schemaLabel: `Schema ${index}`,
    shape: shapeOf({ path, ...overrides }),
  }));
  return {
    path,
    origins,
    representativeShape: origins[0].shape,
    hasDatatypeConflict: false,
  };
}

describe('fieldLabel', () => {
  it("is the schema's sh:name", () => {
    expect(fieldLabel(field('http://purl.org/dc/terms/title', { name: 'Title' }))).toBe('Title');
  });

  it("falls back to the last segment of the path's IRI", () => {
    expect(fieldLabel(field('http://purl.org/dc/terms/issued'))).toBe('issued');
    expect(fieldLabel(field('http://www.w3.org/ns/dcat#theme'))).toBe('theme');
    expect(fieldLabel(field('urn:x:y', { name: '  ' }))).toBe('urn:x:y');
  });
});

describe('shortIri', () => {
  it('reads an IRI as its last segment, and anything else as it is', () => {
    expect(shortIri('http://publications.europa.eu/resource/authority/access-right/PUBLIC')).toBe(
      'PUBLIC',
    );
    expect(shortIri('http://www.w3.org/ns/dcat#theme')).toBe('theme');
    expect(shortIri('https://example.org/datasets/')).toBe('datasets');
    expect(shortIri('urn:x:y')).toBe('urn:x:y');
    expect(shortIri('Cohort study / 2021')).toBe('Cohort study / 2021');
  });
});

describe('rankFacetFields', () => {
  it('puts fields with an sh:order first, lowest first, then fields with values to pick, then required ones, then by how many declare them, then by name', () => {
    const fields = [
      field('urn:by-name-b', { name: 'b', nodeKind: 'IRI' }),
      field('urn:by-name-a', { name: 'A', nodeKind: 'IRI' }),
      field('urn:shared', { name: 'z', nodeKind: 'IRI' }, { name: 'z', nodeKind: 'IRI' }),
      field('urn:required', { name: 'y', nodeKind: 'IRI', minCount: 1 }),
      field('urn:free-text-required', { name: 'v', minCount: 1 }),
      field('urn:second', { name: 'x', order: 2 }),
      field('urn:first', { name: 'w' }, { name: 'w', order: 1 }),
    ];

    expect(rankFacetFields(fields).map((f) => f.path)).toEqual([
      'urn:first',
      'urn:second',
      'urn:required',
      'urn:shared',
      'urn:by-name-a',
      'urn:by-name-b',
      'urn:free-text-required',
    ]);
  });

  it('puts a field some resource uses before any no resource uses, whatever their order', () => {
    const fields = [
      { ...field('urn:unused', { name: 'a', order: 1 }), inUse: false },
      { ...field('urn:used', { name: 'b' }), inUse: true },
      field('urn:unknown', { name: 'c', order: 2 }),
    ];

    expect(rankFacetFields(fields).map((f) => f.path)).toEqual([
      'urn:unknown',
      'urn:used',
      'urn:unused',
    ]);
  });

  it('ranks a date, a number, a boolean and a list of allowed values with picked values, above free text', () => {
    const XSD = 'http://www.w3.org/2001/XMLSchema#';
    const fields = [
      field('urn:text', { name: 'a' }),
      field('urn:date', { name: 'b', datatype: `${XSD}date` }),
      field('urn:number', { name: 'c', datatype: `${XSD}integer` }),
      field('urn:boolean', { name: 'd', datatype: `${XSD}boolean` }),
      field('urn:select', { name: 'e', in: ['x'] }),
    ];

    expect(rankFacetFields(fields).at(-1)?.path).toBe('urn:text');
  });

  it('counts a schema declaring a field twice once', () => {
    const twiceInOne: FilterField = {
      ...field('urn:a', { name: 'a' }),
      origins: [0, 1].map(() => ({
        schemaId: 'only',
        schemaLabel: 'Only',
        shape: shapeOf({ path: 'urn:a' }),
      })),
    };
    const inTwo = field('urn:b', { name: 'b' }, { name: 'b' });

    expect(rankFacetFields([twiceInOne, inTwo]).map((f) => f.path)).toEqual(['urn:b', 'urn:a']);
  });
});

describe('splitFacetFields', () => {
  it('shows the most prominent fields and puts the rest, by name, under more', () => {
    const fields = [
      field('urn:c', { name: 'c' }),
      field('urn:a', { name: 'a' }),
      field('urn:b', { name: 'b' }),
      field('urn:top', { name: 'z', order: 1 }),
    ];

    const { main, more } = splitFacetFields(fields, 2);

    expect(main.map((f) => f.path)).toEqual(['urn:top', 'urn:a']);
    expect(more.map((f) => f.path)).toEqual(['urn:b', 'urn:c']);
  });
});
