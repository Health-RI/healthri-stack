import { deriveFacetWidget } from './facet-kind';
import type { FilterField } from './filter-field';

/** How many facets a panel shows before the rest go under "More filters". */
export const MAIN_FACET_COUNT = 8;

const ABSOLUTE_IRI = /^[a-z][a-z0-9+.-]*:/i;

/**
 * How an IRI reads short: its last path or fragment segment (`.../access-right/PUBLIC` reads
 * `PUBLIC`), which is what tells IRIs from one namespace apart. Anything that isn't an absolute
 * IRI, or has no such segment, reads as it is.
 */
export function shortIri(value: string): string {
  if (!ABSOLUTE_IRI.test(value)) {
    return value;
  }
  const segments = value.split(/[#/]/).filter((segment) => segment !== '');
  return segments.length > 1 ? (segments.at(-1) ?? value) : value;
}

/** What a facet is called: its schema's `sh:name`, or else the last segment of its path's IRI. */
export function fieldLabel(field: FilterField): string {
  const name = field.representativeShape.name;
  return name !== null && name.trim() !== '' ? name : shortIri(field.path);
}

interface Prominence {
  /** Whether some resource has a value for the field (or nobody knows it hasn't). */
  inUse: boolean;
  /** The smallest `sh:order` any declaration gives, or none. */
  order: number | null;
  /** Whether the field takes free text, which the panel's text box already searches. */
  freeText: boolean;
  /** Whether some declaration requires the property (`sh:minCount` of at least one). */
  mandatory: boolean;
  /** How many schemas (or, in a catalog, sources) declare the field. */
  declaredBy: number;
}

function prominenceOf(field: FilterField): Prominence {
  const shapes = field.origins.map((origin) => origin.shape);
  const orders = shapes.map((shape) => shape.order).filter((order) => order !== null);
  return {
    inUse: field.inUse !== false,
    order: orders.length === 0 ? null : Math.min(...orders),
    freeText: deriveFacetWidget(field.representativeShape) === 'text',
    mandatory: shapes.some((shape) => (shape.minCount ?? 0) >= 1),
    declaredBy: new Set(field.origins.map((origin) => origin.schemaId)).size,
  };
}

const byLabel = (a: FilterField, b: FilterField): number =>
  fieldLabel(a).localeCompare(fieldLabel(b), undefined, { sensitivity: 'base' }) ||
  a.path.localeCompare(b.path);

/**
 * Orders fields from most to least prominent, by what the schemas themselves say, since the
 * catalog knows no vocabulary to pick "important" fields by, and by what the data says: a field
 * some resource has a value for comes before one none does; then a field with an `sh:order`
 * (lowest first); then fields with values to pick from (IRIs, allowed values, booleans) or a
 * range (dates, numbers) before free text, which the text box already searches and whose values
 * make a poor list; then fields the schemas require (`sh:minCount`); then those more schemas or
 * sources declare; then by name.
 */
export function rankFacetFields(fields: readonly FilterField[]): FilterField[] {
  const prominence = new Map(fields.map((field) => [field, prominenceOf(field)]));
  const of = (field: FilterField): Prominence => prominence.get(field) ?? prominenceOf(field);
  return [...fields].sort((a, b) => {
    const [pa, pb] = [of(a), of(b)];
    if (pa.inUse !== pb.inUse) {
      return pa.inUse ? -1 : 1;
    }
    if (pa.order !== pb.order) {
      return (pa.order ?? Number.POSITIVE_INFINITY) - (pb.order ?? Number.POSITIVE_INFINITY);
    }
    if (pa.freeText !== pb.freeText) {
      return pa.freeText ? 1 : -1;
    }
    if (pa.mandatory !== pb.mandatory) {
      return pa.mandatory ? -1 : 1;
    }
    return pb.declaredBy - pa.declaredBy || byLabel(a, b);
  });
}

/**
 * Splits fields into the facets a panel shows (the `mainCount` most prominent, in that order; see
 * `rankFacetFields`) and the rest, sorted by name, to go under "More filters".
 */
export function splitFacetFields(
  fields: readonly FilterField[],
  mainCount: number = MAIN_FACET_COUNT,
): { main: FilterField[]; more: FilterField[] } {
  const ranked = rankFacetFields(fields);
  return { main: ranked.slice(0, mainCount), more: ranked.slice(mainCount).sort(byLabel) };
}
