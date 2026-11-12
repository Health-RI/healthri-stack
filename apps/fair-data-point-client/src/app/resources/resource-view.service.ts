import { Service } from '@angular/core';
import {
  type ResourceView,
  buildResourceView,
  detectResourceType,
  parsePropertyShapes,
  rankTargetClasses,
} from '@health-ri/shacl-form';

/** A schema's SHACL document and the classes it declares, as much of a schema as a view needs. */
export interface ViewSchema {
  readonly shacl: string;
  readonly targetClasses: readonly string[];
}

/**
 * Turns a resource's RDF into the labelled rows the resource page reads. Given the schema it
 * conforms to, rows follow that schema's property order and names; without one every property is
 * named after itself.
 */
@Service()
export class ResourceViewService {
  /** `null` when the document cannot be read as a typed resource, so the page can say so. */
  build(turtle: string, schema: ViewSchema | null): ResourceView | null {
    try {
      if (schema === null) {
        return buildResourceView(turtle, [], null);
      }
      const targetClass = detectResourceType(
        turtle,
        rankTargetClasses(schema.shacl, schema.targetClasses),
      );
      const shapes = targetClass === null ? [] : parsePropertyShapes(schema.shacl, [targetClass]);
      return buildResourceView(turtle, shapes, targetClass);
    } catch {
      // Unparsable Turtle or SHACL: there is nothing readable to show, and the RDF tab still has
      // the raw document.
      return null;
    }
  }
}
