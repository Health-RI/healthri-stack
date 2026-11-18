import {
  describeTargetClasses,
  parsePropertyShapes,
  rankTargetClasses,
  targetClassesOf,
} from './property-shape';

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
        node: null,
        class: null,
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

describe('parsePropertyShapes with several node shapes for one class', () => {
  const TURTLE = `
    @prefix sh: <http://www.w3.org/ns/shacl#> .
    @prefix dct: <http://purl.org/dc/terms/> .
    @prefix dcat: <http://www.w3.org/ns/dcat#> .
    @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

    <urn:test:base> a sh:NodeShape ; sh:targetClass dcat:Dataset ;
      sh:property [ sh:path dct:title ; sh:datatype xsd:string ; sh:minCount 0 ; sh:maxCount 5 ] .
    <urn:test:profile> a sh:NodeShape ; sh:targetClass dcat:Dataset ;
      sh:property [ sh:path dct:title ; sh:name "Title" ; sh:minCount 1 ; sh:maxCount 2 ] ,
                  [ sh:path dct:description ] .
  `;

  it('merges restatements of one path into a single, strictest shape', () => {
    const shapes = shapeFor(TURTLE);
    expect(shapes.map((shape) => shape.path)).toEqual([
      'http://purl.org/dc/terms/title',
      'http://purl.org/dc/terms/description',
    ]);
    expect(shapes[0]).toMatchObject({
      name: 'Title',
      datatype: 'http://www.w3.org/2001/XMLSchema#string',
      minCount: 1,
      maxCount: 2,
    });
  });
});

describe('rankTargetClasses', () => {
  it('drops classes without shapes and puts the richest class first', () => {
    const turtle = `
      @prefix sh: <http://www.w3.org/ns/shacl#> .
      @prefix ex: <urn:ex:> .
      <urn:s:small> a sh:NodeShape ; sh:targetClass ex:Small ; sh:property [ sh:path ex:a ] .
      <urn:s:big> a sh:NodeShape ; sh:targetClass ex:Big ;
        sh:property [ sh:path ex:a ] , [ sh:path ex:b ] , [ sh:path ex:c ] .
    `;
    expect(rankTargetClasses(turtle, ['urn:ex:Small', 'urn:ex:Empty', 'urn:ex:Big'])).toEqual([
      'urn:ex:Big',
      'urn:ex:Small',
    ]);
  });
});

describe('describeTargetClasses', () => {
  const turtle = `
    @prefix sh: <http://www.w3.org/ns/shacl#> .
    @prefix ex: <urn:ex:> .
    <urn:s:small> a sh:NodeShape ; sh:targetClass ex:Small ; sh:property [ sh:path ex:a ] .
    <urn:s:big> a sh:NodeShape ; sh:targetClass ex:Big ;
      sh:property [ sh:path ex:a ; sh:minCount 1 ] , [ sh:path ex:b ; sh:minCount 2 ] , [ sh:path ex:c ] .
  `;

  it('counts the fields and the required fields of each class, richest first', () => {
    expect(describeTargetClasses(turtle, ['urn:ex:Small', 'urn:ex:Big'])).toEqual([
      { targetClass: 'urn:ex:Big', fieldCount: 3, requiredCount: 2 },
      { targetClass: 'urn:ex:Small', fieldCount: 1, requiredCount: 0 },
    ]);
  });
});

describe('targetClassesOf', () => {
  it('lists every class a node shape targets, once, in document order', () => {
    expect(
      targetClassesOf(`
        @prefix sh: <http://www.w3.org/ns/shacl#> .
        <urn:a> sh:targetClass <urn:Dataset> .
        <urn:b> sh:targetClass <urn:Agent> .
        <urn:c> sh:targetClass <urn:Dataset> .`),
    ).toEqual(['urn:Dataset', 'urn:Agent']);
  });
});

describe('merging shapes of one path', () => {
  it('keeps the node kind both shapes allow', () => {
    const [theme] = parsePropertyShapes(
      `@prefix sh: <http://www.w3.org/ns/shacl#> .
       <urn:a> sh:targetClass <urn:Dataset> ;
         sh:property [ sh:path <urn:theme> ; sh:nodeKind sh:BlankNodeOrIRI ] .
       <urn:b> sh:targetClass <urn:Dataset> ;
         sh:property [ sh:path <urn:theme> ; sh:nodeKind sh:IRI ] .`,
      ['urn:Dataset'],
    );
    expect(theme?.nodeKind).toBe('IRI');
  });
});
