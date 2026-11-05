import type { PropertyShape } from '@health-ri/shacl-form';
import fixtures from '../../fixtures/facet-kinds.json';
import { deriveFacetWidget, facetKindOf } from './facet-kind';

/**
 * The cases in `fixtures/facet-kinds.json` are also run by `federated-catalog-server`'s
 * `fields.rs`, which decides on its side how a field is filtered and refuses a search that
 * filters it another way. The rule the UI uses and the server's must agree, and this shared table
 * is what keeps them from drifting apart.
 */
interface Case {
  name: string;
  shape: { datatype?: string; nodeKind?: string; in?: string[] };
  widget: string;
  facet: string;
}

const shapeOf = ({ datatype, nodeKind, in: allowed }: Case['shape']): PropertyShape => ({
  path: 'urn:test:path',
  name: null,
  datatype: datatype ?? null,
  nodeKind: nodeKind ?? null,
  in: allowed ?? null,
  minCount: null,
  maxCount: null,
  order: null,
  editor: null,
});

describe('widget and facet choice', () => {
  it.each(fixtures as Case[])('$name', ({ shape, widget, facet }) => {
    const derived = deriveFacetWidget(shapeOf(shape));

    expect(derived).toBe(widget);
    expect(facetKindOf(derived)).toBe(facet);
  });

  it('ignores a dash:editor hint, which the server never reads', () => {
    const shape = { ...shapeOf({}), editor: 'DateTimePickerEditor' };

    expect(deriveFacetWidget(shape)).toBe('text');
  });
});
