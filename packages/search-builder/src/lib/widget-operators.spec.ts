import { deriveWidget, type PropertyShape } from '@health-ri/shacl-form';
import fixtures from '../../fixtures/widget-operators.json';
import { OPERATORS_BY_WIDGET } from './filter-operator';

/**
 * The cases in `fixtures/widget-operators.json` are also run by `federated-catalog-server`'s
 * `fields.rs`, which decides on its side which operators a field accepts. The server's
 * rule and the one the UI shows must agree, and this shared table is what keeps them from
 * drifting apart.
 */
interface Case {
  name: string;
  shape: { datatype?: string; nodeKind?: string; in?: string[] };
  widget: string;
  operators: string[];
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

describe('widget and operator choice', () => {
  it.each(fixtures as Case[])('$name', ({ shape, widget, operators }) => {
    const derived = deriveWidget(shapeOf(shape));

    expect(derived).toBe(widget);
    // eslint-disable-next-line security/detect-object-injection -- `derived` is `deriveWidget`'s own closed WidgetKind union, never user input.
    expect([...OPERATORS_BY_WIDGET[derived]]).toEqual(operators);
  });
});
