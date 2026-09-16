import { computeLayout } from './layout';
import type { ShapeGraph } from './shape-graph';

function node(id: string, propertyCount: number) {
  return {
    id,
    label: id,
    targetClasses: [],
    properties: Array.from({ length: propertyCount }, (_, index) => ({
      path: `urn:test:p${index}`,
      valueType: null,
      minCount: null,
      maxCount: null,
      targetShapeId: null,
    })),
  };
}

describe('computeLayout', () => {
  it('returns an empty, zero-height layout for an empty graph', () => {
    const layout = computeLayout({ nodes: [], edges: [] });
    expect(layout.nodes).toEqual([]);
    expect(layout.edges).toEqual([]);
    expect(layout.height).toBe(0);
  });

  it('gives every node a non-overlapping position and a size that grows with its property count', () => {
    const graph: ShapeGraph = { nodes: [node('a', 1), node('b', 10)], edges: [] };
    const layout = computeLayout(graph);

    const [a, b] = layout.nodes;
    expect(a.height).toBeLessThan(b.height);
    // A 2-node graph lays out in a single column (round(sqrt(2)) = 1), so b sits directly below a.
    expect(b.y).toBeGreaterThanOrEqual(a.y + a.height);
    expect(a.x).toBe(b.x);
  });

  it('draws an edge as a line clipped to both boxes borders, not their centers', () => {
    const graph: ShapeGraph = {
      nodes: [node('a', 1), node('b', 1), node('c', 1), node('d', 1)],
      edges: [{ fromShapeId: 'a', toShapeId: 'd', path: 'urn:test:p0' }],
    };
    const layout = computeLayout(graph);

    const [edge] = layout.edges;
    const a = layout.nodes.find((n) => n.id === 'a');
    const d = layout.nodes.find((n) => n.id === 'd');
    expect(a).toBeDefined();
    expect(d).toBeDefined();
    if (!a || !d) {
      throw new Error('unreachable - asserted above');
    }

    // The start point sits on a's border (on one of its four edges), not at its center.
    const aCenterX = a.x + a.width / 2;
    const aCenterY = a.y + a.height / 2;
    const onVerticalEdge = edge.x1 === a.x || edge.x1 === a.x + a.width;
    const onHorizontalEdge = edge.y1 === a.y || edge.y1 === a.y + a.height;
    expect(onVerticalEdge || onHorizontalEdge).toBe(true);
    expect([edge.x1, edge.y1]).not.toEqual([aCenterX, aCenterY]);

    const onVerticalEdgeD = edge.x2 === d.x || edge.x2 === d.x + d.width;
    const onHorizontalEdgeD = edge.y2 === d.y || edge.y2 === d.y + d.height;
    expect(onVerticalEdgeD || onHorizontalEdgeD).toBe(true);
  });

  it('omits self-referencing edges from the rendered edge list', () => {
    const graph: ShapeGraph = {
      nodes: [node('a', 1)],
      edges: [{ fromShapeId: 'a', toShapeId: 'a', path: 'urn:test:p0' }],
    };
    expect(computeLayout(graph).edges).toEqual([]);
  });

  it('drops an edge referencing a shape id absent from the graph rather than erroring', () => {
    const graph: ShapeGraph = {
      nodes: [node('a', 1)],
      edges: [{ fromShapeId: 'a', toShapeId: 'missing', path: 'urn:test:p0' }],
    };
    expect(computeLayout(graph).edges).toEqual([]);
  });
});
