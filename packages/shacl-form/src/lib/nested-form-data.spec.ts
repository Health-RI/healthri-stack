import { Parser, Store } from 'n3';
import { filledRecords, nestedValuesFromRdf, type NestedValues } from './nested-form-data';
import type { NestedShape } from './nested-shape';
import type { PropertyShape } from './property-shape';
import { valuesToRdf } from './resource-form-data';

const DATASET = 'http://www.w3.org/ns/dcat#Dataset';
const AGENT = 'http://xmlns.com/foaf/0.1/Agent';
const TITLE = 'http://purl.org/dc/terms/title';
const PUBLISHER = 'http://purl.org/dc/terms/publisher';
const ACCESS = 'http://purl.org/dc/terms/accessRights';
const NAME = 'http://xmlns.com/foaf/0.1/name';
const MBOX = 'http://xmlns.com/foaf/0.1/mbox';
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const SUBJECT = 'urn:ex:dataset';

function shape(path: string, extra: Partial<PropertyShape> = {}): PropertyShape {
  return {
    path,
    name: null,
    datatype: null,
    nodeKind: null,
    in: null,
    minCount: null,
    maxCount: null,
    order: null,
    editor: null,
    ...extra,
  };
}

const SHAPES = [shape(TITLE), shape(PUBLISHER, { node: 'urn:ex:AgentShape' })];
const NESTED = new Map<string, NestedShape>([
  [PUBLISHER, { typeIri: AGENT, shapes: [shape(NAME), shape(MBOX, { nodeKind: 'IRI' })] }],
]);

function store(turtle: string): Store {
  return new Store(new Parser().parse(turtle));
}

function save(values: NestedValues, existing?: string): Store {
  return store(
    valuesToRdf(SUBJECT, DATASET, SHAPES, { [TITLE]: ['Cohort'] }, existing, {
      shapes: NESTED,
      values,
    }),
  );
}

describe('nested records', () => {
  it('writes a new publisher as a typed record holding its fields', () => {
    const saved = save({
      [PUBLISHER]: [
        { origin: null, iri: '', values: { [NAME]: ['UMC Biobank'], [MBOX]: ['mailto:b@x'] } },
      ],
    });

    const [publisher] = saved.getObjects(SUBJECT, PUBLISHER, null);
    expect(publisher?.termType).toBe('BlankNode');
    expect(saved.countQuads(publisher ?? null, RDF_TYPE, AGENT, null)).toBe(1);
    expect(saved.getObjects(publisher ?? null, NAME, null)[0]?.value).toBe('UMC Biobank');
    expect(saved.getObjects(publisher ?? null, MBOX, null)[0]?.termType).toBe('NamedNode');
  });

  it("uses the record's own web address when it has one", () => {
    const saved = save({
      [PUBLISHER]: [{ origin: null, iri: 'https://ror.org/x', values: { [NAME]: ['Org'] } }],
    });

    expect(saved.getObjects(SUBJECT, PUBLISHER, null)[0]?.value).toBe('https://ror.org/x');
    expect(saved.countQuads('https://ror.org/x', RDF_TYPE, AGENT, null)).toBe(1);
  });

  it('skips a record nothing was filled in for', () => {
    const saved = save({ [PUBLISHER]: [{ origin: null, iri: ' ', values: { [NAME]: [''] } }] });

    expect(saved.getObjects(SUBJECT, PUBLISHER, null)).toHaveLength(0);
  });

  const STORED = `@prefix dct: <http://purl.org/dc/terms/> . @prefix foaf: <http://xmlns.com/foaf/0.1/> .
    <urn:ex:dataset> a <http://www.w3.org/ns/dcat#Dataset> ; dct:title "Cohort" ;
      dct:publisher [ a foaf:Agent ; foaf:name "Old name"@en ; <urn:ex:note> "kept" ] .`;

  it('reads a stored record back by position, with its fields', () => {
    expect(nestedValuesFromRdf(STORED, SUBJECT, NESTED)).toEqual({
      [PUBLISHER]: [{ origin: 0, iri: '', values: { [NAME]: ['Old name'] } }],
    });
  });

  it('edits a stored record in place, keeping what the form does not know', () => {
    const saved = save(
      { [PUBLISHER]: [{ origin: 0, iri: '', values: { [NAME]: ['New name'] } }] },
      STORED,
    );

    const publishers = saved.getObjects(SUBJECT, PUBLISHER, null);
    expect(publishers).toHaveLength(1);
    const [publisher] = publishers;
    expect(saved.getObjects(publisher ?? null, NAME, null).map((term) => term.value)).toEqual([
      'New name',
    ]);
    expect(saved.getObjects(publisher ?? null, 'urn:ex:note', null)[0]?.value).toBe('kept');
  });

  it('removes a record taken out of the form, with its description', () => {
    const saved = save({ [PUBLISHER]: [] }, STORED);

    expect(saved.getObjects(SUBJECT, PUBLISHER, null)).toHaveLength(0);
    expect(saved.getQuads(null, NAME, null, null)).toHaveLength(0);
  });

  it('leaves a property the form did not touch as stored', () => {
    const saved = save({}, STORED);

    expect(saved.getQuads(null, NAME, null, null)).toHaveLength(1);
  });
});

describe('class references', () => {
  it('types a web address given for a class-valued field as that class', () => {
    const shapes = [shape(ACCESS, { class: 'http://purl.org/dc/terms/RightsStatement' })];
    const saved = store(
      valuesToRdf(SUBJECT, DATASET, shapes, { [ACCESS]: ['http://ex.org/access/PUBLIC'] }),
    );

    expect(saved.getObjects(SUBJECT, ACCESS, null)[0]?.termType).toBe('NamedNode');
    expect(
      saved.countQuads(
        'http://ex.org/access/PUBLIC',
        RDF_TYPE,
        'http://purl.org/dc/terms/RightsStatement',
        null,
      ),
    ).toBe(1);
  });

  it('writes a value of a blank-node-or-IRI field as a web address, not text', () => {
    const shapes = [shape(ACCESS, { nodeKind: 'BlankNodeOrIRI' })];
    const saved = store(valuesToRdf(SUBJECT, DATASET, shapes, { [ACCESS]: ['http://ex.org/a'] }));

    expect(saved.getObjects(SUBJECT, ACCESS, null)[0]?.termType).toBe('NamedNode');
  });
});

describe('filledRecords', () => {
  it('counts a record with anything in it, and not an empty one', () => {
    expect(
      filledRecords({
        [PUBLISHER]: [
          { origin: null, iri: '', values: { [NAME]: ['Org'] } },
          { origin: null, iri: '', values: { [NAME]: [''] } },
        ],
        [ACCESS]: [{ origin: null, iri: '', values: {} }],
      }),
    ).toEqual({ [PUBLISHER]: [''] });
  });
});
