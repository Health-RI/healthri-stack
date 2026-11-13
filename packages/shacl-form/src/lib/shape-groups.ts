import type { PropertyShape } from './property-shape';

/** A form's properties split by whether a value is asked for, each keeping the shapes' order. */
export interface ShapeGroups {
  readonly required: readonly PropertyShape[];
  readonly optional: readonly PropertyShape[];
}

/** Values keyed by property path, as a form holds them; only what is typed in counts. */
export type ShapeValues = Partial<Record<string, readonly string[]>>;

/** Whether the schema asks for a value (`sh:minCount` of at least 1). */
export function isRequired(shape: PropertyShape): boolean {
  return (shape.minCount ?? 0) >= 1;
}

/** Splits `shapes` into the fields that must be filled in and the ones that need not be. */
export function groupShapes(shapes: readonly PropertyShape[]): ShapeGroups {
  return {
    required: shapes.filter((shape) => isRequired(shape)),
    optional: shapes.filter((shape) => !isRequired(shape)),
  };
}

/**
 * How many required fields have no value yet; a blank entry is not a value. `linked` holds the
 * paths whose value is a nested node the form cannot edit: those are filled, just not by the form.
 */
export function countMissingRequired(
  shapes: readonly PropertyShape[],
  values: ShapeValues,
  linked: ShapeValues = {},
): number {
  return shapes.filter(
    (shape) =>
      isRequired(shape) &&
      !(values[shape.path] ?? []).some((value) => value.trim().length > 0) &&
      (linked[shape.path] ?? []).length === 0,
  ).length;
}
