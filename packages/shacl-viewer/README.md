# SHACL viewer

Turns a metadata schema into a diagram. Each part of the schema (a catalogue, a dataset, a
distribution) becomes a box listing its fields, and a line connects two boxes when a field of one
holds the other. The FAIR Data Point shows this diagram on the page of a schema version, so you can
see how a schema hangs together without reading its SHACL.

The package is called `@health-ri/shacl-viewer`. It only works out what to draw and where; it
draws nothing itself. Each app draws the boxes and lines its own way, so another app, such as the
federated catalog, can show the same diagram.

## What it does

| Step                | What happens                                                                                                                  | In code           |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| **Read the schema** | Finds every shape with its name, the classes it describes, and its fields: what each holds and how many values it may have.   | `parseShapeGraph` |
| **Find the links**  | Draws a line from a field to another shape in the same schema when the field holds that shape, directly or through its class. | `parseShapeGraph` |
| **Place the boxes** | Puts the boxes on a grid and clips each line to the edges of the two boxes it joins.                                          | `computeLayout`   |

## What it shows, and what it leaves out

- **A field that points outside the schema** gets a row in its box but no line. Most of DCAT-AP's
  own vocabulary terms are like this.
- **A field that points back at its own shape** gets no line: a line from a box to itself says
  nothing at this size. DCAT-AP's catalogue (`dct:hasPart`, `dct:isPartOf`) is an example.
- **Not supported:** combinations of shapes (`sh:and`, `sh:or`, `sh:not`, `sh:xone`),
  SPARQL-based constraints and `sh:qualifiedValueShape`. A field that uses one still gets a row,
  without a value type.
- **The layout is a plain grid.** Lines can cross boxes they have nothing to do with; DCAT-AP 2.x,
  with 16 shapes and about 34 lines, shows this. A layout that routes lines around boxes is a
  research topic of its own.

## Tests

```
pnpm nx test shacl-viewer
```

## Details for maintainers

- **The model.** `parseShapeGraph(shaclTurtle)` returns a `ShapeGraph`: every `sh:NodeShape` (id,
  label from `sh:name` or the local name, `sh:targetClass`es, a flat `sh:property` list with path,
  `sh:class` or `sh:datatype`, and cardinality) plus its `edges`. An edge exists when a property's
  value type resolves to another shape in the same document: a direct `sh:node`, or an `sh:class`
  that matches another shape's own `sh:targetClass`. An unresolved property has
  `valueType`/`targetShapeId` set to `null`.
- **The layout.** `computeLayout(shapeGraph)` returns a `ShapeGraphLayout`: `round(sqrt(n))`
  columns, each row as tall as its tallest box, and straight edges clipped to both borders.
- **Why parsing and drawing are split**: the same reason as in `@health-ri/shacl-form`, which keeps
  its parsing apart from the Angular inputs.
