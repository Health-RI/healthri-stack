import { parseShapeGraph } from './shape-graph';

const PREFIXES = `
  @prefix sh: <http://www.w3.org/ns/shacl#> .
  @prefix dct: <http://purl.org/dc/terms/> .
  @prefix dcat: <http://www.w3.org/ns/dcat#> .
  @prefix foaf: <http://xmlns.com/foaf/0.1/> .
  @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
`;

describe('parseShapeGraph', () => {
  it('parses a shape with a plain datatype property and no edges', () => {
    const graph = parseShapeGraph(`
      ${PREFIXES}
      <urn:test:DatasetShape> a sh:NodeShape ;
        sh:name "Dataset" ;
        sh:targetClass dcat:Dataset ;
        sh:property [
          sh:path dct:title ;
          sh:datatype xsd:string ;
          sh:minCount 1 ;
          sh:maxCount 1 ;
        ] .
    `);

    expect(graph.nodes).toEqual([
      {
        id: 'urn:test:DatasetShape',
        label: 'Dataset',
        targetClasses: ['http://www.w3.org/ns/dcat#Dataset'],
        properties: [
          {
            path: 'http://purl.org/dc/terms/title',
            valueType: 'http://www.w3.org/2001/XMLSchema#string',
            minCount: 1,
            maxCount: 1,
            targetShapeId: null,
          },
        ],
      },
    ]);
    expect(graph.edges).toEqual([]);
  });

  it('falls back to the subject IRI local name when sh:name is absent', () => {
    const graph = parseShapeGraph(`
      ${PREFIXES}
      <urn:test:AgentShape> a sh:NodeShape ; sh:targetClass foaf:Agent .
    `);

    expect(graph.nodes[0].label).toBe('AgentShape');
  });

  it('draws an edge for a sh:node reference to another shape defined in the same document', () => {
    const graph = parseShapeGraph(`
      ${PREFIXES}
      <urn:test:CatalogShape> a sh:NodeShape ;
        sh:targetClass dcat:Catalog ;
        sh:property [ sh:path dct:creator ; sh:node <urn:test:AgentShape> ] .

      <urn:test:AgentShape> a sh:NodeShape ; sh:targetClass foaf:Agent .
    `);

    expect(graph.edges).toEqual([
      {
        fromShapeId: 'urn:test:CatalogShape',
        toShapeId: 'urn:test:AgentShape',
        path: 'http://purl.org/dc/terms/creator',
      },
    ]);
    expect(graph.nodes[0].properties[0].targetShapeId).toBe('urn:test:AgentShape');
  });

  it('draws an edge for a sh:class reference matching another shape own target class', () => {
    const graph = parseShapeGraph(`
      ${PREFIXES}
      <urn:test:CatalogShape> a sh:NodeShape ;
        sh:targetClass dcat:Catalog ;
        sh:property [ sh:path dct:creator ; sh:class foaf:Agent ] .

      <urn:test:AgentShape> a sh:NodeShape ; sh:targetClass foaf:Agent .
    `);

    expect(graph.edges).toEqual([
      {
        fromShapeId: 'urn:test:CatalogShape',
        toShapeId: 'urn:test:AgentShape',
        path: 'http://purl.org/dc/terms/creator',
      },
    ]);
  });

  it('does not draw an edge for sh:class/sh:node references the document never defines a shape for', () => {
    const graph = parseShapeGraph(`
      ${PREFIXES}
      <urn:test:CatalogShape> a sh:NodeShape ;
        sh:targetClass dcat:Catalog ;
        sh:property [ sh:path dct:language ; sh:class <urn:test:ExternalLinguisticSystem> ] .
    `);

    expect(graph.edges).toEqual([]);
    expect(graph.nodes[0].properties[0].targetShapeId).toBeNull();
    // The external reference is still visible as the property's own value type, just not as a
    // graph edge - nothing about the property itself is dropped.
    expect(graph.nodes[0].properties[0].valueType).toBe('urn:test:ExternalLinguisticSystem');
  });

  it('parses a self-referencing property (e.g. dct:hasPart on the same shape) without erroring', () => {
    const graph = parseShapeGraph(`
      ${PREFIXES}
      <urn:test:CatalogShape> a sh:NodeShape ;
        sh:targetClass dcat:Catalog ;
        sh:property [ sh:path dct:hasPart ; sh:class dcat:Catalog ] .
    `);

    expect(graph.edges).toEqual([
      {
        fromShapeId: 'urn:test:CatalogShape',
        toShapeId: 'urn:test:CatalogShape',
        path: 'http://purl.org/dc/terms/hasPart',
      },
    ]);
  });

  it('returns an empty graph for a document with no sh:NodeShape', () => {
    const graph = parseShapeGraph(`${PREFIXES} <urn:test:x> dct:title "not a shape" .`);
    expect(graph).toEqual({ nodes: [], edges: [] });
  });
});
