import { parseNestedShapes } from './nested-shape';
import { parsePropertyShapes } from './property-shape';

const DATASET = 'http://www.w3.org/ns/dcat#Dataset';
const PUBLISHER = 'http://purl.org/dc/terms/publisher';
const THEME = 'http://www.w3.org/ns/dcat#theme';
const NAME = 'http://xmlns.com/foaf/0.1/name';

const PREFIXES = `
@prefix sh: <http://www.w3.org/ns/shacl#> . @prefix dct: <http://purl.org/dc/terms/> .
@prefix dcat: <http://www.w3.org/ns/dcat#> . @prefix foaf: <http://xmlns.com/foaf/0.1/> .
@prefix skos: <http://www.w3.org/2004/02/skos/core#> . @prefix ex: <urn:ex:> .`;

function nestedOf(shacl: string) {
  const turtle = PREFIXES + shacl;
  return parseNestedShapes(turtle, parsePropertyShapes(turtle, [DATASET]));
}

describe('parseNestedShapes', () => {
  it('describes a sh:node value by that node shape, typed as its target class (Health-RI)', () => {
    const nested = nestedOf(`
      ex:DatasetShape sh:targetClass dcat:Dataset ;
        sh:property [ sh:path dct:publisher ; sh:node ex:AgentShape ] .
      ex:AgentShape sh:targetClass foaf:Agent ;
        sh:property [ sh:path foaf:name ; sh:name "name" ; sh:minCount 1 ] .`);

    const publisher = nested.get(PUBLISHER);
    expect(publisher?.typeIri).toBe('http://xmlns.com/foaf/0.1/Agent');
    expect(publisher?.shapes.map((shape) => shape.path)).toEqual([NAME]);
  });

  it('describes a sh:class value by the shapes targeting that class (DCAT-AP)', () => {
    const nested = nestedOf(`
      ex:DatasetShape sh:targetClass dcat:Dataset ;
        sh:property [ sh:path dct:publisher ; sh:class foaf:Agent ] .
      ex:Agent sh:targetClass foaf:Agent ; sh:property [ sh:path foaf:name ; sh:minCount 1 ] .`);

    expect(nested.get(PUBLISHER)?.typeIri).toBe('http://xmlns.com/foaf/0.1/Agent');
    expect(nested.get(PUBLISHER)?.shapes).toHaveLength(1);
  });

  it('leaves out a class no shape describes: its value is only a web address', () => {
    const nested = nestedOf(`
      ex:DatasetShape sh:targetClass dcat:Dataset ;
        sh:property [ sh:path dcat:theme ; sh:class skos:Concept ] ,
                    [ sh:path dct:title ] .`);

    expect(nested.has(THEME)).toBe(false);
    expect(nested.size).toBe(0);
  });
});
