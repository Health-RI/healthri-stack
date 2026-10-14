import { TestBed } from '@angular/core/testing';
import { SchemaShapeDiagram } from './schema-shape-diagram';

const PREFIXES = `
  @prefix sh: <http://www.w3.org/ns/shacl#> .
  @prefix dct: <http://purl.org/dc/terms/> .
  @prefix dcat: <http://www.w3.org/ns/dcat#> .
  @prefix foaf: <http://xmlns.com/foaf/0.1/> .
  @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
`;

describe('SchemaShapeDiagram', () => {
  it('shows a message instead of an empty diagram when there is no sh:NodeShape', () => {
    const fixture = TestBed.createComponent(SchemaShapeDiagram);
    fixture.componentRef.setInput(
      'shaclTurtle',
      `${PREFIXES} <urn:test:x> dct:title "not a shape" .`,
    );
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain(
      'No sh:NodeShape found in this document to diagram.',
    );
    expect(fixture.nativeElement.querySelector('svg')).toBeNull();
  });

  it('renders one box per shape, with a shortened label for each property', () => {
    const fixture = TestBed.createComponent(SchemaShapeDiagram);
    fixture.componentRef.setInput(
      'shaclTurtle',
      `${PREFIXES}
      <urn:test:DatasetShape> a sh:NodeShape ;
        sh:name "Dataset" ;
        sh:targetClass dcat:Dataset ;
        sh:property [ sh:path dct:title ; sh:datatype xsd:string ; sh:minCount 1 ; sh:maxCount 1 ] .
      `,
    );
    fixture.detectChanges();

    const boxes = fixture.nativeElement.querySelectorAll('.schema-shape-diagram__box');
    expect(boxes.length).toBe(1);
    expect(
      fixture.nativeElement.querySelector('.schema-shape-diagram__title').textContent.trim(),
    ).toBe('Dataset');
    expect(
      fixture.nativeElement.querySelector('.schema-shape-diagram__property').textContent.trim(),
    ).toBe('title: XMLSchema#string [1..1]');
  });

  it('labels an edge-producing property with an arrow to the other shape, not its raw IRI', () => {
    const fixture = TestBed.createComponent(SchemaShapeDiagram);
    fixture.componentRef.setInput(
      'shaclTurtle',
      `${PREFIXES}
      <urn:test:CatalogShape> a sh:NodeShape ;
        sh:targetClass dcat:Catalog ;
        sh:property [ sh:path dct:creator ; sh:node <urn:test:AgentShape> ] .

      <urn:test:AgentShape> a sh:NodeShape ; sh:name "Agent" ; sh:targetClass foaf:Agent .
      `,
    );
    fixture.detectChanges();

    const properties = Array.from(
      fixture.nativeElement.querySelectorAll('.schema-shape-diagram__property'),
    ) as HTMLElement[];
    const creatorRow = properties.find((el) => el.textContent?.includes('creator'));
    expect(creatorRow?.textContent?.trim()).toBe('creator → Agent');
    expect(fixture.nativeElement.querySelectorAll('.schema-shape-diagram__edge').length).toBe(1);
  });
});
