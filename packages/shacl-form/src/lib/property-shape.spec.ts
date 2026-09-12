import { parsePropertyShapes } from './property-shape';

const TARGET_CLASS = 'http://www.w3.org/ns/dcat#Dataset';

function shapeFor(turtle: string) {
  return parsePropertyShapes(turtle, [TARGET_CLASS]);
}

describe('parsePropertyShapes', () => {
  it('parses a flat property with datatype, name, cardinality and order', () => {
    const shapes = shapeFor(`
      @prefix sh: <http://www.w3.org/ns/shacl#> .
      @prefix dct: <http://purl.org/dc/terms/> .
      @prefix dcat: <http://www.w3.org/ns/dcat#> .
      @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

      <urn:test:shape> a sh:NodeShape ;
        sh:targetClass dcat:Dataset ;
        sh:property [
          sh:path dct:title ;
          sh:name "Title" ;
          sh:datatype xsd:string ;
          sh:minCount 1 ;
          sh:maxCount 1 ;
          sh:order 0 ;
        ] .
    `);

    expect(shapes).toEqual([
      {
        path: 'http://purl.org/dc/terms/title',
        name: 'Title',
        datatype: 'http://www.w3.org/2001/XMLSchema#string',
        nodeKind: null,
        in: null,
        minCount: 1,
        maxCount: 1,
        order: 0,
        editor: null,
      },
    ]);
  });

  it('reads sh:nodeKind and dash:editor', () => {
    const shapes = shapeFor(`
      @prefix sh: <http://www.w3.org/ns/shacl#> .
      @prefix dash: <http://datashapes.org/dash#> .
      @prefix dct: <http://purl.org/dc/terms/> .
      @prefix dcat: <http://www.w3.org/ns/dcat#> .

      <urn:test:shape> a sh:NodeShape ;
        sh:targetClass dcat:Dataset ;
        sh:property [
          sh:path dct:publisher ;
          sh:nodeKind sh:IRI ;
          dash:editor dash:URIEditor ;
        ] .
    `);

    expect(shapes[0].nodeKind).toBe('IRI');
    expect(shapes[0].editor).toBe('URIEditor');
  });

  it('resolves sh:in to its list values', () => {
    const shapes = shapeFor(`
      @prefix sh: <http://www.w3.org/ns/shacl#> .
      @prefix dct: <http://purl.org/dc/terms/> .
      @prefix dcat: <http://www.w3.org/ns/dcat#> .

      <urn:test:shape> a sh:NodeShape ;
        sh:targetClass dcat:Dataset ;
        sh:property [
          sh:path dct:accessRights ;
          sh:in ( "public" "restricted" "non-public" ) ;
        ] .
    `);

    expect(shapes[0].in).toEqual(['public', 'restricted', 'non-public']);
  });

  it('still returns a row for a property with no datatype or nodeKind (e.g. sh:node only)', () => {
    const shapes = shapeFor(`
      @prefix sh: <http://www.w3.org/ns/shacl#> .
      @prefix dct: <http://purl.org/dc/terms/> .
      @prefix dcat: <http://www.w3.org/ns/dcat#> .

      <urn:test:shape> a sh:NodeShape ;
        sh:targetClass dcat:Dataset ;
        sh:property [
          sh:path dct:creator ;
          sh:node <urn:test:agent-shape> ;
        ] .
    `);

    expect(shapes).toHaveLength(1);
    expect(shapes[0].datatype).toBeNull();
    expect(shapes[0].nodeKind).toBeNull();
  });

  it('ignores shapes targeting a different class', () => {
    const shapes = shapeFor(`
      @prefix sh: <http://www.w3.org/ns/shacl#> .
      @prefix dct: <http://purl.org/dc/terms/> .
      @prefix ex: <urn:example:> .

      <urn:test:other-shape> a sh:NodeShape ;
        sh:targetClass ex:SomethingElse ;
        sh:property [ sh:path dct:title ] .
    `);

    expect(shapes).toEqual([]);
  });

  it('sorts by sh:order, with unordered properties sorting last', () => {
    const shapes = shapeFor(`
      @prefix sh: <http://www.w3.org/ns/shacl#> .
      @prefix dct: <http://purl.org/dc/terms/> .
      @prefix dcat: <http://www.w3.org/ns/dcat#> .

      <urn:test:shape> a sh:NodeShape ;
        sh:targetClass dcat:Dataset ;
        sh:property [ sh:path dct:description ; sh:order 1 ] ;
        sh:property [ sh:path dct:identifier ] ;
        sh:property [ sh:path dct:title ; sh:order 0 ] .
    `);

    expect(shapes.map((shape) => shape.path)).toEqual([
      'http://purl.org/dc/terms/title',
      'http://purl.org/dc/terms/description',
      'http://purl.org/dc/terms/identifier',
    ]);
  });
});
