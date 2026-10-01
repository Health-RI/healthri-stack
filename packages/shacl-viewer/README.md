# shacl-viewer

Framework-agnostic parsing of a SHACL shapes graph into a diagram-ready model: every
`sh:NodeShape`, its own `sh:property` constraints, the edges between shapes those properties
imply, and a simple grid layout. Deliberately split from rendering — this package only produces
data (`ShapeGraph`, `ShapeGraphLayout`), never SVG/DOM — so it isn't tied to `fair-data-point-client`
and can be reused by another app (e.g. `federated-catalog-client`) with its own rendering component, the
same split `@health-ri/shacl-form` already uses between parsing and Angular widgets.

## Model

- `parseShapeGraph(shaclTurtle)` — every `sh:NodeShape` (id, `sh:name` or local-name label,
  `sh:targetClass`es, flattened `sh:property` list: path, `sh:class`/`sh:datatype`, cardinality),
  plus `edges`: one per property whose value type resolves to _another shape defined in the same
  document_ — either a direct `sh:node` reference, or a `sh:class` that matches another shape's
  own `sh:targetClass`. A property referencing an external class/shape this document doesn't
  itself define (most of DCAT-AP's own vocabulary terms) still gets a row, just with no edge.
- `computeLayout(shapeGraph)` — lays shapes out on a grid (`round(sqrt(node count))` columns, each
  row sized to its tallest box) and draws each edge as a straight line clipped to both boxes'
  borders. Self-referencing edges (a shape whose own property points back at itself — DCAT-AP's
  `dcat:Catalog`'s `dct:hasPart`/`dct:isPartOf` are real examples) are omitted from the rendered
  edges: a line from a box's border back to the same box carries no information at this scale.

## Deliberately deferred

Same spirit as `shacl-form`'s own README: `sh:and`/`sh:or`/`sh:not`/`sh:xone` composition,
SPARQL-based constraints, and `sh:qualifiedValueShape` aren't represented. A property using one of
these still gets a row (`valueType`/`targetShapeId` left `null`) rather than being dropped. The
layout itself is a plain grid, not a force-directed or hierarchical graph layout — those are a
research area of their own; dense cross-cutting edges (DCAT-AP 2.x's 16 shapes produce ~34) will
cross over unrelated boxes rather than routing around them.

## Running unit tests

Run `nx test shacl-viewer` to execute the unit tests via [Jest](https://jestjs.io).
