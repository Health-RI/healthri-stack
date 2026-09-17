import type { PropertyShape } from '@health-ri/shacl-form';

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
  /** `true` when the schemas sharing this path disagree on datatype/nodeKind/`sh:in`. */
  hasDatatypeConflict: boolean;
}

export interface SchemaPropertyShapes {
  schemaId: string;
  schemaLabel: string;
  shapes: readonly PropertyShape[];
}

function shapesAgree(a: PropertyShape, b: PropertyShape): boolean {
  return (
    a.datatype === b.datatype &&
    a.nodeKind === b.nodeKind &&
    JSON.stringify(a.in) === JSON.stringify(b.in)
  );
}

function plainTextFallback(path: string, name: string | null): PropertyShape {
  return {
    path,
    name,
    datatype: null,
    nodeKind: null,
    in: null,
    minCount: null,
    maxCount: null,
    order: null,
    editor: null,
  };
}

/**
 * Unions property shapes across one or more schemas by `path`, so a search builder scoped to
 * several schemas at once offers one field per distinct property instead of duplicates. When
 * every schema declaring a given path agrees on its datatype/nodeKind/`sh:in`, the merged field
 * behaves exactly like that shared shape. When they disagree, the field still appears — rather
 * than being dropped or arbitrarily picking one schema's definition — but falls back to a
 * plain-text representation and is flagged `hasDatatypeConflict`, so the UI can only offer the
 * safe common-denominator (contains/equals as raw text) operators for it.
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
    const hasDatatypeConflict = rest.some((origin) => !shapesAgree(origin.shape, first.shape));
    return {
      path,
      origins,
      representativeShape: hasDatatypeConflict
        ? plainTextFallback(path, first.shape.name)
        : first.shape,
      hasDatatypeConflict,
    };
  });
}
