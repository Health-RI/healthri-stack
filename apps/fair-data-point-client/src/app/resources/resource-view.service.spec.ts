import { TestBed } from '@angular/core/testing';
import { ResourceViewService } from './resource-view.service';

const SHACL = `
  @prefix sh: <http://www.w3.org/ns/shacl#> .
  @prefix dct: <http://purl.org/dc/terms/> .
  @prefix ex: <urn:ex:> .
  ex:LicenceShape a sh:NodeShape ; sh:targetClass ex:Licence ;
    sh:property [ sh:path ex:note ; sh:name "Licence note" ] .
  ex:ThingShape a sh:NodeShape ; sh:targetClass ex:Thing ;
    sh:property [ sh:path dct:title ; sh:name "Name" ; sh:order 1 ] ,
                [ sh:path ex:code ; sh:name "Code" ; sh:order 0 ] .
`;

const TURTLE = `
  @prefix dct: <http://purl.org/dc/terms/> .
  @prefix ex: <urn:ex:> .
  <urn:thing> a ex:Thing ; dct:title "A thing" ; ex:code "T-1" ; ex:licence <urn:licence> .
  <urn:licence> a ex:Licence ; ex:note "CC-BY" .
`;

describe('ResourceViewService', () => {
  let service: ResourceViewService;

  beforeEach(() => {
    service = TestBed.inject(ResourceViewService);
  });

  it("names and orders rows by the schema's shapes for the resource's own class", () => {
    const view = service.build(TURTLE, {
      shacl: SHACL,
      targetClasses: ['urn:ex:Licence', 'urn:ex:Thing'],
    });

    expect(view?.rows.map((row) => row.label)).toEqual(['Code', 'Name', 'licence']);
    expect(view?.types).toEqual(['urn:ex:Thing']);
  });

  it('names every property after itself without a schema', () => {
    const view = service.build(TURTLE, null);

    expect(view?.rows.map((row) => row.label)).toEqual(['title', 'code', 'licence']);
  });

  it('is null for a document that cannot be read', () => {
    expect(service.build('not turtle', null)).toBeNull();
    expect(
      service.build('not turtle', { shacl: SHACL, targetClasses: ['urn:ex:Thing'] }),
    ).toBeNull();
  });
});
