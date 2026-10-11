import type { PropertyShape } from '@health-ri/shacl-form';
import { mergeFilterFields, type SchemaPropertyShapes } from './filter-field';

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

const XSD_STRING = 'http://www.w3.org/2001/XMLSchema#string';
const XSD_INTEGER = 'http://www.w3.org/2001/XMLSchema#integer';

function schema(id: string, shapes: PropertyShape[]): SchemaPropertyShapes {
  return { schemaId: id, schemaLabel: `Schema ${id}`, shapes };
}

describe('mergeFilterFields', () => {
  it('merges the same path across schemas into one field when they agree', () => {
    const titleA = shapeOf({ path: 'urn:dct:title', datatype: XSD_STRING });
    const titleB = shapeOf({ path: 'urn:dct:title', datatype: XSD_STRING });

    const fields = mergeFilterFields([schema('a', [titleA]), schema('b', [titleB])]);

    expect(fields).toHaveLength(1);
    expect(fields[0].path).toBe('urn:dct:title');
    expect(fields[0].origins).toHaveLength(2);
    expect(fields[0].hasDatatypeConflict).toBe(false);
    expect(fields[0].representativeShape).toEqual(titleA);
  });

  it('keeps a field appearing only in one of several selected schemas', () => {
    const onlyInA = shapeOf({ path: 'urn:only:a' });
    const onlyInB = shapeOf({ path: 'urn:only:b' });

    const fields = mergeFilterFields([schema('a', [onlyInA]), schema('b', [onlyInB])]);

    expect(fields.map((field) => field.path).sort()).toEqual(['urn:only:a', 'urn:only:b']);
  });

  it('falls back to a plain-text representation and flags a conflict when schemas disagree', () => {
    const asString = shapeOf({
      path: 'urn:conflicting',
      datatype: XSD_STRING,
      name: 'Conflicting',
    });
    const asInteger = shapeOf({ path: 'urn:conflicting', datatype: XSD_INTEGER });

    const fields = mergeFilterFields([schema('a', [asString]), schema('b', [asInteger])]);

    expect(fields).toHaveLength(1);
    expect(fields[0].hasDatatypeConflict).toBe(true);
    expect(fields[0].representativeShape).toEqual({
      path: 'urn:conflicting',
      name: 'Conflicting',
      datatype: null,
      nodeKind: null,
      in: null,
      minCount: null,
      maxCount: null,
      order: null,
      editor: null,
    });
  });

  it('returns an empty list for no selected schemas', () => {
    expect(mergeFilterFields([])).toEqual([]);
  });
});
