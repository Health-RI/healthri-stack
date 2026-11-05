import type { PropertyShape } from '@health-ri/shacl-form';
import { deriveFacetWidget } from './facet-kind';

/** One schema's contribution to a merged `FilterField` — kept so the UI can show which schema(s) declared a field. */
export interface FilterFieldOrigin {
  schemaId: string;
  schemaLabel: string;
  shape: PropertyShape;
}

export interface FilterField {
  path: string;
  origins: readonly FilterFieldOrigin[];
  /** The shape to derive a widget/operators from. A plain-text fallback when origins conflict — see `hasDatatypeConflict`. */
  representativeShape: PropertyShape;
  /** `true` when the schemas' declarations of this path can't all hold (see `mergeFilterFields`). */
  hasDatatypeConflict: boolean;
  /**
   * Whether some resource has a value for the field, when that is known. A schema can declare far
   * more than any resource fills in, and a facet on an unused field finds nothing.
   */
  inUse?: boolean;
}

export interface SchemaPropertyShapes {
  schemaId: string;
  schemaLabel: string;
  shapes: readonly PropertyShape[];
}

const XSD = 'http://www.w3.org/2001/XMLSchema#';
const DATE_DATATYPES = new Set([`${XSD}date`, `${XSD}dateTime`]);

/** The kinds of node an `sh:nodeKind` allows, as a set: blank node, IRI, literal. */
const NODE_KINDS: ReadonlyMap<string, number> = new Map([
  ['BlankNode', 0b001],
  ['IRI', 0b010],
  ['Literal', 0b100],
  ['BlankNodeOrIRI', 0b011],
  ['BlankNodeOrLiteral', 0b101],
  ['IRIOrLiteral', 0b110],
]);

/** A declaration that constrains nothing. */
const UNCONSTRAINED: PropertyShape = {
  path: '',
  name: null,
  datatype: null,
  nodeKind: null,
  in: null,
  minCount: null,
  maxCount: null,
  order: null,
  editor: null,
};

/**
 * What a field falls back to when its declarations conflict: no datatype, node kind or value list,
 * so it is filtered as raw text. The first declaration's name, order and minimum count are kept:
 * they say what the field is called and how prominent it is, not what its values are.
 */
function plainTextFallback(first: PropertyShape): PropertyShape {
  return {
    ...UNCONSTRAINED,
    path: first.path,
    name: first.name,
    minCount: first.minCount,
    order: first.order,
  };
}

/** Marks two declarations that can't both hold. */
const CONFLICT = Symbol('conflict');

/** Equal, or both dates, or both numbers; the first one given is kept. */
function unifyDatatype(
  mine: string | null,
  theirs: string | null,
): string | null | typeof CONFLICT {
  if (mine === null || theirs === null || mine === theirs) {
    return mine ?? theirs;
  }
  const bothDates = DATE_DATATYPES.has(mine) && DATE_DATATYPES.has(theirs);
  const bothNumbers =
    facetWidgetOfDatatype(mine) === 'number' && facetWidgetOfDatatype(theirs) === 'number';
  return bothDates || bothNumbers ? mine : CONFLICT;
}

function facetWidgetOfDatatype(datatype: string): string {
  return deriveFacetWidget({ ...UNCONSTRAINED, datatype });
}

/** The node kind both allow, the narrower one; a node kind this doesn't know constrains nothing. */
function unifyNodeKind(
  mine: string | null,
  theirs: string | null,
): string | null | typeof CONFLICT {
  const mineSet = mine === null ? undefined : NODE_KINDS.get(mine);
  const theirsSet = theirs === null ? undefined : NODE_KINDS.get(theirs);
  if (mineSet === undefined) {
    return theirsSet === undefined ? null : theirs;
  }
  if (theirsSet === undefined) {
    return mine;
  }
  const both = mineSet & theirsSet;
  return [...NODE_KINDS].find(([, set]) => set === both)?.[0] ?? CONFLICT;
}

/**
 * The one shape both declarations of a property describe, or `null` when they can't both hold.
 * A declaration is a set of constraints, so the merge is their conjunction: an aspect one leaves
 * out agrees with anything the other says, an IRI fits a blank node or IRI, a literal fits a
 * datatype, and a date and a date-time (or two kinds of number) are the same kind of value. Where
 * both narrow it the first one's value is kept. What a field is called and how prominent it is
 * never conflict. `federated-catalog-server`'s `fields.rs` merges by the same rule (they share a
 * test table, `fixtures/shape-merge.json`).
 */
function unifyShapes(mine: PropertyShape, theirs: PropertyShape): PropertyShape | null {
  const datatype = unifyDatatype(mine.datatype, theirs.datatype);
  const nodeKind = unifyNodeKind(mine.nodeKind, theirs.nodeKind);
  const sameValues =
    mine.in === null || theirs.in === null || JSON.stringify(mine.in) === JSON.stringify(theirs.in);
  if (datatype === CONFLICT || nodeKind === CONFLICT || !sameValues) {
    return null;
  }
  const orders = [mine.order, theirs.order].filter((order) => order !== null);
  const minCounts = [mine.minCount, theirs.minCount].filter((count) => count !== null);
  return {
    ...mine,
    name: mine.name ?? theirs.name,
    datatype,
    nodeKind,
    in: mine.in ?? theirs.in,
    order: orders.length === 0 ? null : Math.min(...orders),
    minCount: minCounts.length === 0 ? null : Math.max(...minCounts),
    editor: mine.editor ?? theirs.editor,
  };
}

/**
 * Unions property shapes across one or more schemas by `path`, so a search scoped to several
 * schemas at once offers one field per distinct property instead of duplicates. When the
 * declarations of a path agree (see `unifyShapes`), the merged field behaves like the shape they
 * describe together. When they can't all hold, the field still appears — rather than being
 * dropped or arbitrarily picking one schema's definition — but falls back to a plain-text
 * representation and is flagged `hasDatatypeConflict`, so it is only ever filtered as raw text.
 */
export function mergeFilterFields(perSchema: readonly SchemaPropertyShapes[]): FilterField[] {
  const originsByPath = new Map<string, FilterFieldOrigin[]>();
  for (const schema of perSchema) {
    for (const shape of schema.shapes) {
      const origins = originsByPath.get(shape.path) ?? [];
      origins.push({ schemaId: schema.schemaId, schemaLabel: schema.schemaLabel, shape });
      originsByPath.set(shape.path, origins);
    }
  }

  return Array.from(originsByPath.entries()).map(([path, origins]) => {
    const [first, ...rest] = origins;
    const unified = rest.reduce<PropertyShape | null>(
      (merged, origin) => (merged === null ? null : unifyShapes(merged, origin.shape)),
      first.shape,
    );
    return {
      path,
      origins,
      representativeShape: unified ?? plainTextFallback(first.shape),
      hasDatatypeConflict: unified === null,
    };
  });
}
