import { Service } from '@angular/core';
import {
  type PropertyShape,
  describeTargetClasses,
  isRequired,
  parsePropertyShapes,
} from '@health-ri/shacl-form';

/** One property of a class, ready to show in a table. */
export interface FieldRow {
  readonly path: string;
  readonly name: string;
  /** What a value looks like: a datatype, `IRI`, the allowed values, or `text`. */
  readonly type: string;
  /** How many values are allowed, e.g. `1..1`, `0..*`. */
  readonly cardinality: string;
  readonly required: boolean;
}

/** One class a schema can describe, with the fields its form would ask for. */
export interface ClassRow {
  readonly iri: string;
  readonly fieldCount: number;
  readonly requiredCount: number;
  readonly fields: readonly FieldRow[];
}

export interface SchemaClasses {
  /** The classes that have fields, richest first. */
  readonly classes: readonly ClassRow[];
  /** How many of the schema's classes declare no field of their own. */
  readonly withoutFields: number;
}

/** What a field with no datatype, node kind or allowed values is shown as. */
const DEFAULT_TYPE = 'text';
/** An unbounded `sh:maxCount`. */
const UNBOUNDED = '*';

/** `http://www.w3.org/2001/XMLSchema#date` -> `date`; anything else is left as it is. */
function localName(iri: string): string {
  return iri.slice(Math.max(iri.lastIndexOf('#'), iri.lastIndexOf('/'), iri.lastIndexOf(':')) + 1);
}

/** `contactPoint` -> `contact point`, for a property the schema gave no name. */
function humanize(iri: string): string {
  return localName(iri)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase();
}

function typeOf(shape: PropertyShape): string {
  if (shape.in !== null) {
    return `one of ${shape.in.join(', ')}`;
  }
  if (shape.datatype !== null) {
    return localName(shape.datatype);
  }
  return shape.nodeKind ?? DEFAULT_TYPE;
}

function toFieldRow(shape: PropertyShape): FieldRow {
  return {
    path: shape.path,
    name: shape.name ?? humanize(shape.path),
    type: typeOf(shape),
    cardinality: `${shape.minCount ?? 0}..${shape.maxCount ?? UNBOUNDED}`,
    required: isRequired(shape),
  };
}

/**
 * What a schema lets a person describe: its classes, and for each the fields its form asks for.
 * Reads the schema's SHACL the same way the resource form does, so what this lists is exactly what
 * creating a resource of that class will show.
 */
@Service()
export class SchemaClassesService {
  describe(shacl: string, targetClasses: readonly string[]): SchemaClasses {
    const described = describeTargetClasses(shacl, targetClasses);
    return {
      classes: described.map(({ targetClass, fieldCount, requiredCount }) => ({
        iri: targetClass,
        fieldCount,
        requiredCount,
        fields: parsePropertyShapes(shacl, [targetClass]).map((shape) => toFieldRow(shape)),
      })),
      withoutFields: targetClasses.length - described.length,
    };
  }
}
