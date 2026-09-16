import type { ShapeGraph, ShapeGraphEdge, ShapeGraphNode, ShapeGraphProperty } from './shape-graph';

const BOX_WIDTH = 260;
const HEADER_HEIGHT = 28;
const ROW_HEIGHT = 16;
const BOX_PADDING = 8;
const GRID_GAP = 32;

/** A {@link ShapeGraphProperty} with the y-offset (from its own box's top-left corner) its row
 * should be drawn at — a renderer never needs to know this layout's own row-height constants. */
export interface LayoutedShapeProperty extends ShapeGraphProperty {
  y: number;
}

export interface LayoutedShapeNode extends Omit<ShapeGraphNode, 'properties'> {
  x: number;
  y: number;
  width: number;
  height: number;
  properties: LayoutedShapeProperty[];
}

export interface LayoutedShapeEdge extends ShapeGraphEdge {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface ShapeGraphLayout {
  nodes: LayoutedShapeNode[];
  edges: LayoutedShapeEdge[];
  width: number;
  height: number;
}

function boxHeight(node: ShapeGraphNode): number {
  return HEADER_HEIGHT + node.properties.length * ROW_HEIGHT + BOX_PADDING * 2;
}

/**
 * The point where the ray from a box's center towards `(targetX, targetY)` exits that box —
 * standard axis-aligned-rectangle ray clipping, scaling by whichever axis reaches its half-extent
 * first. Used to end an edge line at a box's *border* rather than drawing it into the box's own
 * content.
 */
function clipToBoxBorder(
  centerX: number,
  centerY: number,
  halfWidth: number,
  halfHeight: number,
  targetX: number,
  targetY: number,
): { x: number; y: number } {
  const dx = targetX - centerX;
  const dy = targetY - centerY;
  if (dx === 0 && dy === 0) {
    return { x: centerX, y: centerY };
  }
  const scaleX = dx === 0 ? Number.POSITIVE_INFINITY : halfWidth / Math.abs(dx);
  const scaleY = dy === 0 ? Number.POSITIVE_INFINITY : halfHeight / Math.abs(dy);
  const scale = Math.min(scaleX, scaleY);
  return { x: centerX + dx * scale, y: centerY + dy * scale };
}

/**
 * Lays every shape out on a simple grid (roughly `sqrt(node count)` columns, each row sized to
 * its tallest box) and draws each edge as a straight line, clipped to both boxes' borders.
 *
 * Deliberately not a force-directed or hierarchical graph layout — those are a research area of
 * their own, not something to hand-roll for a first version. A grid keeps every shape reachable
 * and legible at the scale this repo's real schemas actually reach (DCAT-AP 2.x's 16 shapes fits
 * a 4x4 grid); dense cross-cutting edges will cross over unrelated boxes rather than routing
 * around them, a known, acceptable limitation of this simpler approach.
 *
 * Self-referencing edges (a shape's own property pointing back at itself — DCAT-AP's
 * `dcat:Catalog`'s `dct:hasPart`/`dct:isPartOf` are real examples) are omitted from the returned
 * `edges`: a line from a box's border back to the same box's border carries no useful visual
 * information at this layout's grid scale. They're still present in the `ShapeGraph` this is
 * built from, for any other consumer that wants them.
 */
export function computeLayout(graph: ShapeGraph): ShapeGraphLayout {
  const columns = Math.max(1, Math.round(Math.sqrt(graph.nodes.length)));

  const rowHeights = new Map<number, number>();
  for (const [index, node] of graph.nodes.entries()) {
    const row = Math.floor(index / columns);
    rowHeights.set(row, Math.max(rowHeights.get(row) ?? 0, boxHeight(node)));
  }
  const rowY = new Map<number, number>();
  let cumulativeY = 0;
  for (let row = 0; row < rowHeights.size; row += 1) {
    rowY.set(row, cumulativeY);
    cumulativeY += (rowHeights.get(row) ?? 0) + GRID_GAP;
  }

  const nodes: LayoutedShapeNode[] = graph.nodes.map((node, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    return {
      ...node,
      x: column * (BOX_WIDTH + GRID_GAP),
      y: rowY.get(row) ?? 0,
      width: BOX_WIDTH,
      height: boxHeight(node),
      properties: node.properties.map((property, propertyIndex) => ({
        ...property,
        y: HEADER_HEIGHT + BOX_PADDING + propertyIndex * ROW_HEIGHT + ROW_HEIGHT * 0.75,
      })),
    };
  });
  const nodesById = new Map(nodes.map((node) => [node.id, node]));

  const edges: LayoutedShapeEdge[] = [];
  for (const edge of graph.edges) {
    if (edge.fromShapeId === edge.toShapeId) {
      continue;
    }
    const from = nodesById.get(edge.fromShapeId);
    const to = nodesById.get(edge.toShapeId);
    if (!from || !to) {
      continue;
    }
    const fromCenter = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
    const toCenter = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
    const start = clipToBoxBorder(
      fromCenter.x,
      fromCenter.y,
      from.width / 2,
      from.height / 2,
      toCenter.x,
      toCenter.y,
    );
    const end = clipToBoxBorder(
      toCenter.x,
      toCenter.y,
      to.width / 2,
      to.height / 2,
      fromCenter.x,
      fromCenter.y,
    );
    edges.push({ ...edge, x1: start.x, y1: start.y, x2: end.x, y2: end.y });
  }

  const width = columns * (BOX_WIDTH + GRID_GAP) - GRID_GAP;
  const height = cumulativeY - GRID_GAP;
  return { nodes, edges, width: Math.max(width, 0), height: Math.max(height, 0) };
}
