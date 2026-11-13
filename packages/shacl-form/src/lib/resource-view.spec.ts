import type { PropertyShape } from './property-shape';
import { buildResourceView, nestedLabels } from './resource-view';

const DCT = 'http://purl.org/dc/terms/';
const DCAT = 'http://www.w3.org/ns/dcat#';

function shape(path: string, name: string | null): PropertyShape {
  return {
    path,
    name,
    datatype: null,
    nodeKind: null,
    in: null,
    minCount: null,
    maxCount: null,
    order: null,
    editor: null,
  };
}

const DOCUMENT = `
  @prefix dct: <http://purl.org/dc/terms/> .
  @prefix dcat: <http://www.w3.org/ns/dcat#> .
  @prefix foaf: <http://xmlns.com/foaf/0.1/> .
  @prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
  <urn:dataset> a dcat:Dataset ;
    dct:title "Kohorte"@de, "Cohort"@en ;
    dct:identifier "HRI-1" ;
    dct:publisher <urn:publisher> ;
    dct:license <https://licences.example/cc-by> ;
    dcat:contactPoint [ a vcard:Kind ; vcard:fn "Data Office" ; vcard:hasEmail <mailto:data@example.org> ] ;
    dcat:keyword "genomics" .
  <urn:publisher> a foaf:Agent ; foaf:name "Health-RI" .
`;

describe('buildResourceView', () => {
  const shapes = [
    shape(`${DCT}title`, 'title'),
    shape(`${DCT}publisher`, 'publisher'),
    shape(`${DCAT}contactPoint`, 'contact point'),
    shape(`${DCT}identifier`, null),
  ];

  it("lists the shapes' properties first, in their order and with their names", () => {
    const view = buildResourceView(DOCUMENT, shapes, `${DCAT}Dataset`);

    expect(view?.rows.slice(0, 4).map((row) => row.label)).toEqual([
      'title',
      'publisher',
      'contact point',
      'identifier',
    ]);
  });

  it('adds properties the shapes do not name after them, labelled from the property', () => {
    const view = buildResourceView(DOCUMENT, shapes, `${DCAT}Dataset`);

    expect(view?.rows.slice(4).map((row) => row.label)).toEqual(['license', 'keyword']);
  });

  it('shows the preferred-language title, and the types of the resource itself', () => {
    const view = buildResourceView(DOCUMENT, shapes, null);

    expect(view?.rows[0]?.values.map((value) => value.text)).toEqual(['Kohorte', 'Cohort']);
    expect(view?.types).toEqual([`${DCAT}Dataset`]);
  });

  it('shows a linked node by its own label, keeping its IRI to link to', () => {
    const publisher = buildResourceView(DOCUMENT, shapes, null)?.rows.find(
      (row) => row.label === 'publisher',
    );

    expect(publisher?.values).toEqual([
      { text: 'Health-RI', iri: 'urn:publisher', details: [], nested: false },
    ]);
  });

  it('unfolds a nested node under its label, without repeating the label', () => {
    const contact = buildResourceView(DOCUMENT, shapes, null)?.rows.find(
      (row) => row.label === 'contact point',
    );

    expect(contact?.values[0]?.text).toBe('Data Office');
    expect(contact?.values[0]?.details.map((row) => [row.label, row.values[0]?.text])).toEqual([
      ['email', 'data@example.org'],
    ]);
  });

  it('shows a node with no label by a readable name made from its IRI, keeping the IRI to link to', () => {
    const license = buildResourceView(DOCUMENT, shapes, null)?.rows.find(
      (row) => row.label === 'license',
    );

    expect(license?.values[0]).toEqual({
      text: 'cc-by',
      iri: 'https://licences.example/cc-by',
      details: [],
      nested: false,
    });
  });

  it('works without any shapes, naming every property after itself', () => {
    const view = buildResourceView(DOCUMENT, [], null);

    expect(view?.rows.map((row) => row.label)).toContain('contact point');
  });

  it("describes the node of the schema's class, not one it merely mentions", () => {
    const view = buildResourceView(DOCUMENT, [], 'http://xmlns.com/foaf/0.1/Agent');

    expect(view?.rows.map((row) => row.label)).toEqual(['name']);
  });

  it('names a property after the last part of a urn too', () => {
    const view = buildResourceView('<urn:a> a <urn:T> ; <urn:ex:contactPoint> "x" .', [], null);

    expect(view?.rows.map((row) => row.label)).toEqual(['contact point']);
  });

  it('is null for a document with no typed node or that does not parse', () => {
    expect(buildResourceView('<urn:a> <urn:b> "c" .', [], null)).toBeNull();
    expect(buildResourceView('this is not turtle', [], null)).toBeNull();
  });
});

describe('nestedLabels', () => {
  const shapes = [
    shape(`${DCT}publisher`, 'publisher'),
    shape(`${DCAT}contactPoint`, 'contact point'),
  ];

  it('names the nested nodes a form cannot edit, and leaves linked IRIs and literals out', () => {
    expect(nestedLabels(DOCUMENT, shapes, `${DCAT}Dataset`, 'a linked record')).toEqual({
      [`${DCAT}contactPoint`]: ['Data Office'],
    });
  });

  it('falls back to the first literal, then to the given name, for a nested node with no label', () => {
    const turtle = `
      @prefix dct: <http://purl.org/dc/terms/> .
      @prefix dcat: <http://www.w3.org/ns/dcat#> .
      @prefix ex: <urn:ex:> .
      <urn:d> a dcat:Dataset ;
        dcat:contactPoint [ ex:code "ROR-1" ], [ a ex:Empty ] .
    `;
    expect(nestedLabels(turtle, shapes, `${DCAT}Dataset`, 'a linked record')).toEqual({
      [`${DCAT}contactPoint`]: ['ROR-1', 'a linked record'],
    });
  });

  it('is empty when the document does not parse', () => {
    expect(nestedLabels('not turtle {', shapes, null, 'x')).toEqual({});
  });
});
