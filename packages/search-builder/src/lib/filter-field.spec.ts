import type { PropertyShape } from '@health-ri/shacl-form';
import fixtures from '../../fixtures/shape-merge.json';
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

  describe('the table shared with the server', () => {
    /**
     * The cases in `fixtures/shape-merge.json` are also run by `federated-catalog-server`'s
     * `fields.rs`, which merges a catalog's sources' declarations by the same rule; the FAIR Data
     * Point merges its own schemas here. Both must turn the same declarations into the same field.
     */
    interface FixtureShape {
      datatype?: string;
      nodeKind?: string;
      in?: string[];
    }
    interface Case {
      name: string;
      shapes: FixtureShape[];
      merged: FixtureShape | null;
    }
    const fromFixture = ({ datatype, nodeKind, in: allowed }: FixtureShape): PropertyShape =>
      shapeOf({
        path: 'urn:p',
        datatype: datatype ?? null,
        nodeKind: nodeKind ?? null,
        in: allowed ?? null,
      });

    it.each(fixtures as Case[])('$name', ({ shapes, merged }) => {
      const [field] = mergeFilterFields(
        shapes.map((shape, index) => schema(`s${index}`, [fromFixture(shape)])),
      );

      expect(field.hasDatatypeConflict).toBe(merged === null);
      if (merged !== null) {
        expect(field.representativeShape).toEqual(fromFixture(merged));
      }
    });
  });

  it('keeps the lowest order, the highest minimum count and the first name a declaration gives', () => {
    const [field] = mergeFilterFields([
      schema('a', [shapeOf({ path: 'urn:p', order: 4 })]),
      schema('b', [shapeOf({ path: 'urn:p', name: 'Title', order: 2, minCount: 1 })]),
    ]);

    expect(field.representativeShape).toMatchObject({ name: 'Title', order: 2, minCount: 1 });
  });
});
