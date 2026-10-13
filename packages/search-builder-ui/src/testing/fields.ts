import type { FacetValues, FilterField, NumberBounds } from '@health-ri/search-builder';
import type { PropertyShape } from '@health-ri/shacl-form';
import { type Observable, of } from 'rxjs';
import type { FacetValueSource } from '../lib/facet-value-source';

export const XSD = 'http://www.w3.org/2001/XMLSchema#';

/** A field one schema declares with `overrides` on an otherwise empty shape. */
export function fieldOf(path: string, overrides: Partial<PropertyShape> = {}): FilterField {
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

/** A value source answering with fixed data, recording what it was asked. */
export function fakeSource(
  values: FacetValues = { values: [], complete: true },
  bounds: NumberBounds | null = null,
): FacetValueSource & {
  values: jest.Mock<Observable<FacetValues>, [FilterField, string]>;
  bounds: jest.Mock<Observable<NumberBounds | null>, [FilterField]>;
} {
  return {
    values: jest.fn<Observable<FacetValues>, [FilterField, string]>(() => of(values)),
    bounds: jest.fn<Observable<NumberBounds | null>, [FilterField]>(() => of(bounds)),
  };
}
