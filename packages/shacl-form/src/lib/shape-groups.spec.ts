import type { PropertyShape } from './property-shape';
import { countMissingRequired, groupShapes, isRequired } from './shape-groups';

function shape(path: string, minCount: number | null): PropertyShape {
  return {
    path,
    name: null,
    datatype: null,
    nodeKind: null,
    in: null,
    minCount,
    maxCount: null,
    order: null,
    editor: null,
  };
}

const TITLE = shape('urn:title', 1);
const NOTE = shape('urn:note', 0);
const CODE = shape('urn:code', null);
const OWNER = shape('urn:owner', 2);

describe('shape groups', () => {
  it('asks for a value only where the schema requires at least one', () => {
    expect([TITLE, NOTE, CODE, OWNER].map(isRequired)).toEqual([true, false, false, true]);
  });

  it('splits the shapes into required and optional, each in the original order', () => {
    expect(groupShapes([NOTE, TITLE, CODE, OWNER])).toEqual({
      required: [TITLE, OWNER],
      optional: [NOTE, CODE],
    });
  });

  describe('countMissingRequired', () => {
    it('counts required fields with no value', () => {
      expect(countMissingRequired([TITLE, NOTE, OWNER], {})).toBe(2);
    });

    it('does not count a blank or whitespace-only entry as a value', () => {
      expect(countMissingRequired([TITLE, OWNER], { 'urn:title': ['  '], 'urn:owner': [''] })).toBe(
        2,
      );
    });

    it('counts a field once any one of its values is filled in', () => {
      expect(
        countMissingRequired([TITLE, OWNER], { 'urn:title': ['A'], 'urn:owner': ['', 'someone'] }),
      ).toBe(0);
    });

    it('treats a field holding a nested record the form cannot edit as filled', () => {
      expect(countMissingRequired([TITLE, OWNER], {}, { 'urn:owner': ['Health-RI'] })).toBe(1);
    });

    it('ignores optional fields however empty', () => {
      expect(countMissingRequired([NOTE, CODE], {})).toBe(0);
    });
  });
});
