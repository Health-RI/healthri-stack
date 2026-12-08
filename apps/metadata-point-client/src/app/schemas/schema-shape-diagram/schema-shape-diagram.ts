import type { LayoutedShapeNode, ShapeGraphProperty } from '@health-ri/shacl-viewer';
import { computeLayout, parseShapeGraph } from '@health-ri/shacl-viewer';
import { Component, computed, input } from '@angular/core';
import { shortTargetClassLabel } from '../../shared/target-class-pills/target-class-pills';

function cardinality(property: ShapeGraphProperty): string {
  if (property.minCount === null && property.maxCount === null) {
    return '';
  }
  const min = property.minCount ?? 0;
  const max = property.maxCount === null ? '*' : property.maxCount;
  return ` [${min}..${max}]`;
}

/**
 * Renders a SHACL shapes graph (see `@health-ri/shacl-viewer`) as an inline SVG box-and-line
 * diagram: one box per `sh:NodeShape`, its properties listed inside, lines to any other shape a
 * property's value conforms to. All layout math (positions, box sizes, edge clipping) comes from
 * `computeLayout` — this component only turns that data into SVG elements and applies this app's
 * own theme, so the same layout logic stays reusable by another app's own rendering component
 * (see the package's own README for why it's split this way).
 */
@Component({
  selector: 'mdp-schema-shape-diagram',
  imports: [],
  templateUrl: './schema-shape-diagram.html',
  styleUrl: './schema-shape-diagram.scss',
})
export class SchemaShapeDiagram {
  readonly shaclTurtle = input.required<string>();

  protected readonly layout = computed(() => computeLayout(parseShapeGraph(this.shaclTurtle())));

  protected readonly nodeLabelsById = computed(
    () => new Map(this.layout().nodes.map((node) => [node.id, node.label])),
  );

  protected readonly shortLabel = shortTargetClassLabel;
  protected readonly cardinality = cardinality;

  /**
   * The text shown for one property row: an association (`path → OtherShape`) when it resolves
   * to another shape in this graph, an attribute (`path: xsd:date`) when it has a plain
   * class/datatype, or just the bare path otherwise — plus a `[min..max]` cardinality suffix
   * whenever either bound is declared.
   */
  protected propertyLabel(property: ShapeGraphProperty): string {
    const path = shortTargetClassLabel(property.path);
    const targetLabel =
      property.targetShapeId !== null ? this.nodeLabelsById().get(property.targetShapeId) : null;
    if (targetLabel !== undefined && targetLabel !== null) {
      return `${path} → ${targetLabel}${cardinality(property)}`;
    }
    if (property.valueType !== null) {
      return `${path}: ${shortTargetClassLabel(property.valueType)}${cardinality(property)}`;
    }
    return `${path}${cardinality(property)}`;
  }

  protected trackNode(_index: number, node: LayoutedShapeNode): string {
    return node.id;
  }
}
