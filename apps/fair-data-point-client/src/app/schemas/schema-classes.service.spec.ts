import { TestBed } from '@angular/core/testing';
import { SchemaClassesService } from './schema-classes.service';

const SHACL = `
  @prefix sh: <http://www.w3.org/ns/shacl#> .
  @prefix dct: <http://purl.org/dc/terms/> .
  @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
  @prefix ex: <urn:ex:> .
  ex:SmallShape a sh:NodeShape ; sh:targetClass ex:Small ; sh:property [ sh:path ex:note ] .
  ex:BigShape a sh:NodeShape ; sh:targetClass ex:Big ;
    sh:property [ sh:path dct:title ; sh:name "Title" ; sh:datatype xsd:string ; sh:minCount 1 ; sh:maxCount 1 ] ,
                [ sh:path ex:contactPoint ; sh:nodeKind sh:IRI ] ,
                [ sh:path ex:status ; sh:in ("draft" "final") ] ,
                [ sh:path ex:when ; sh:datatype xsd:date ; sh:minCount 0 ] .
`;

describe('SchemaClassesService', () => {
  let service: SchemaClassesService;

  beforeEach(() => {
    service = TestBed.inject(SchemaClassesService);
  });

  it('lists the classes that have fields, richest first, with their counts', () => {
    const result = service.describe(SHACL, ['urn:ex:Small', 'urn:ex:Big']);

    expect(result.classes.map((c) => [c.iri, c.fieldCount, c.requiredCount])).toEqual([
      ['urn:ex:Big', 4, 1],
      ['urn:ex:Small', 1, 0],
    ]);
  });

  it('counts the classes that declare no field of their own', () => {
    expect(
      service.describe(SHACL, ['urn:ex:Big', 'urn:ex:Empty', 'urn:ex:Other']).withoutFields,
    ).toBe(2);
  });

  it('describes each field by name, type and how many values it takes', () => {
    const big = service.describe(SHACL, ['urn:ex:Big']).classes[0];

    expect(big?.fields.map((f) => [f.name, f.type, f.cardinality, f.required])).toEqual([
      ['Title', 'string', '1..1', true],
      ['contact point', 'IRI', '0..*', false],
      ['status', 'one of draft, final', '0..*', false],
      ['when', 'date', '0..*', false],
    ]);
  });

  it('shows a field with nothing declared about its values as text', () => {
    const small = service.describe(SHACL, ['urn:ex:Small']).classes[0];

    expect(small?.fields[0]).toMatchObject({ name: 'note', type: 'text', cardinality: '0..*' });
  });
});
