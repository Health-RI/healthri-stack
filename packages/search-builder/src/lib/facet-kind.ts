import type { PropertyShape } from '@health-ri/shacl-form';

/** How a field is filtered: by picking some of its values (any may match), or by a range. */
export enum FacetKind {
  Values = 'values',
  Range = 'range',
}

/** What kind of value a field takes, which decides its facet and how that facet looks. */
export type FacetWidget = 'text' | 'uri' | 'date' | 'number' | 'boolean' | 'select';

const XSD = 'http://www.w3.org/2001/XMLSchema#';
const DATE_DATATYPES = new Set([`${XSD}date`, `${XSD}dateTime`]);
/** The XSD datatypes whose values are numbers: the ones a range of numbers compares against. */
const NUMERIC_DATATYPES = new Set(
  [
    'decimal',
    'integer',
    'int',
    'long',
    'short',
    'byte',
    'nonNegativeInteger',
    'positiveInteger',
    'nonPositiveInteger',
    'negativeInteger',
    'unsignedLong',
    'unsignedInt',
    'unsignedShort',
    'unsignedByte',
    'double',
    'float',
  ].map((local) => `${XSD}${local}`),
);

export const XSD_BOOLEAN = `${XSD}boolean`;

/**
 * Which kind of value a property shape takes: allowed values first, then the datatype, then an IRI
 * node kind, and plain text otherwise. Read from the plain SHACL constraints only, never a
 * `dash:editor` hint (that says how a form edits a value, not what it is), because
 * `federated-catalog-server` decides the same thing on its side and checks a search against it:
 * both are tested against `fixtures/facet-kinds.json` so they can't drift apart.
 */
export function deriveFacetWidget(shape: PropertyShape): FacetWidget {
  if (shape.in !== null) {
    return 'select';
  }
  if (shape.datatype === XSD_BOOLEAN) {
    return 'boolean';
  }
  if (shape.datatype !== null && DATE_DATATYPES.has(shape.datatype)) {
    return 'date';
  }
  if (shape.datatype !== null && NUMERIC_DATATYPES.has(shape.datatype)) {
    return 'number';
  }
  if (shape.datatype !== null) {
    return 'text';
  }
  return shape.nodeKind === 'IRI' ? 'uri' : 'text';
}

/** Dates and numbers are filtered by a range; everything else by picking values. */
export function facetKindOf(widget: FacetWidget): FacetKind {
  return widget === 'date' || widget === 'number' ? FacetKind.Range : FacetKind.Values;
}
