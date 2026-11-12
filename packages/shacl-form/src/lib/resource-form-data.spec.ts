import type { PropertyShape } from './property-shape';
import { detectResourceType, valuesFromRdf, valuesToRdf } from './resource-form-data';

const TARGET_CLASS = 'http://www.w3.org/ns/dcat#Dataset';
const DISTRIBUTION_CLASS = 'http://www.w3.org/ns/dcat#Distribution';
const CATALOG_CLASS = 'http://www.w3.org/ns/dcat#Catalog';
const DCT_TITLE = 'http://purl.org/dc/terms/title';
const DCT_PUBLISHER = 'http://purl.org/dc/terms/publisher';

const titleShape: PropertyShape = {
  path: DCT_TITLE,
  name: 'Title',
  datatype: 'http://www.w3.org/2001/XMLSchema#string',
  nodeKind: null,
  in: null,
  minCount: 1,
  maxCount: 1,
  order: 0,
  editor: null,
};

const publisherShape: PropertyShape = {
  path: DCT_PUBLISHER,
  name: 'Publisher',
  datatype: null,
  nodeKind: 'IRI',
  in: null,
  minCount: null,
  maxCount: 1,
  order: 1,
  editor: null,
};

describe('valuesFromRdf', () => {
  it('reads one value per property path for the matching subject', () => {
    const result = valuesFromRdf(
      `
      @prefix dct: <http://purl.org/dc/terms/> .
      @prefix dcat: <http://www.w3.org/ns/dcat#> .
      <urn:test:resource> a dcat:Dataset ;
        dct:title "My Dataset" ;
        dct:publisher <urn:test:publisher> .
    `,
      TARGET_CLASS,
      [titleShape, publisherShape],
    );

    expect(result).toEqual({
      subject: 'urn:test:resource',
      values: {
        [DCT_TITLE]: ['My Dataset'],
        [DCT_PUBLISHER]: ['urn:test:publisher'],
      },
    });
  });

  it('returns null when no subject of the target class exists', () => {
    const result = valuesFromRdf(
      `
      @prefix dcat: <http://www.w3.org/ns/dcat#> .
      <urn:test:resource> a dcat:Distribution .
    `,
      TARGET_CLASS,
      [titleShape],
    );

    expect(result).toBeNull();
  });
});

describe('valuesToRdf', () => {
  it('serializes the rdf:type triple plus one triple per non-empty value', () => {
    const turtle = valuesToRdf('urn:test:resource', TARGET_CLASS, [titleShape, publisherShape], {
      [DCT_TITLE]: ['My Dataset'],
      [DCT_PUBLISHER]: ['urn:test:publisher'],
    });

    expect(turtle).toContain('urn:test:resource');
    expect(turtle).toContain('My Dataset');
    expect(turtle).toContain('urn:test:publisher');

    // Round-trips back through the same parser this package's other functions use.
    const roundTripped = valuesFromRdf(turtle, TARGET_CLASS, [titleShape, publisherShape]);
    expect(roundTripped).toEqual({
      subject: 'urn:test:resource',
      values: {
        [DCT_TITLE]: ['My Dataset'],
        [DCT_PUBLISHER]: ['urn:test:publisher'],
      },
    });
  });

  it('skips blank/whitespace-only values rather than emitting an empty literal', () => {
    const turtle = valuesToRdf('urn:test:resource', TARGET_CLASS, [titleShape], {
      [DCT_TITLE]: ['   '],
    });

    const roundTripped = valuesFromRdf(turtle, TARGET_CLASS, [titleShape]);
    // eslint-disable-next-line security/detect-object-injection -- DCT_TITLE is a module-level string constant in this test file, never user input.
    expect(roundTripped?.values[DCT_TITLE]).toBeUndefined();
  });

  it('serializes an IRI-typed value as a named node, not a literal', () => {
    const turtle = valuesToRdf('urn:test:resource', TARGET_CLASS, [publisherShape], {
      [DCT_PUBLISHER]: ['urn:test:publisher'],
    });

    expect(turtle).not.toContain('"urn:test:publisher"');
    expect(turtle).toContain('<urn:test:publisher>');
  });
});

describe('detectResourceType', () => {
  it('returns the candidate whose class the resource actually declares', () => {
    const result = detectResourceType(
      `
      @prefix dcat: <http://www.w3.org/ns/dcat#> .
      <urn:test:resource> a dcat:Distribution .
    `,
      [TARGET_CLASS, DISTRIBUTION_CLASS, CATALOG_CLASS],
    );

    expect(result).toBe(DISTRIBUTION_CLASS);
  });

  it('returns the first matching candidate in the given order when the resource has several types', () => {
    const result = detectResourceType(
      `
      @prefix dcat: <http://www.w3.org/ns/dcat#> .
      <urn:test:resource> a dcat:Catalog, dcat:Dataset .
    `,
      [TARGET_CLASS, CATALOG_CLASS],
    );

    expect(result).toBe(TARGET_CLASS);
  });

  it('returns null when the resource matches none of the candidates', () => {
    const result = detectResourceType(
      `
      @prefix dcat: <http://www.w3.org/ns/dcat#> .
      <urn:test:resource> a dcat:Distribution .
    `,
      [TARGET_CLASS, CATALOG_CLASS],
    );

    expect(result).toBeNull();
  });
});

const LICENSE_CLASS = 'http://purl.org/dc/terms/LicenseDocument';

// Mirrors the seeded COVID dataset: the dataset mentions a licence node, a publisher node and a
// blank-node contact point, and the licence class is listed *before* Dataset by the schema.
const DATASET_WITH_NEIGHBOURS = `
  @prefix dct: <http://purl.org/dc/terms/> .
  @prefix dcat: <http://www.w3.org/ns/dcat#> .
  @prefix foaf: <http://xmlns.com/foaf/0.1/> .
  @prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
  <urn:test:dataset> a dcat:Dataset ;
    dct:title "Cohort"@en ;
    dct:license <urn:test:licence> ;
    dcat:contactPoint [ a vcard:Kind ; vcard:fn "Data Office" ] ;
    dct:publisher <urn:test:publisher> .
  <urn:test:publisher> a foaf:Agent ; foaf:name "Health-RI" .
  <urn:test:licence> a dct:LicenseDocument .
`;

describe('root-aware resource detection', () => {
  it('detects the root subject class, not a class of a node it merely mentions', () => {
    expect(detectResourceType(DATASET_WITH_NEIGHBOURS, [LICENSE_CLASS, TARGET_CLASS])).toBe(
      TARGET_CLASS,
    );
  });

  it('still finds a class that only appears on a referenced node when no root matches', () => {
    expect(detectResourceType(DATASET_WITH_NEIGHBOURS, [LICENSE_CLASS, CATALOG_CLASS])).toBe(
      LICENSE_CLASS,
    );
  });

  it('prefills from the root subject of the class', () => {
    const result = valuesFromRdf(DATASET_WITH_NEIGHBOURS, TARGET_CLASS, [titleShape]);
    expect(result).toEqual({
      subject: 'urn:test:dataset',
      values: { [DCT_TITLE]: ['Cohort'] },
    });
  });
});

describe('valuesToRdf when editing an existing document', () => {
  const edit = (title: string): string =>
    valuesToRdf(
      'urn:test:dataset',
      TARGET_CLASS,
      [titleShape, publisherShape],
      { [DCT_TITLE]: [title], [DCT_PUBLISHER]: ['urn:test:publisher'] },
      DATASET_WITH_NEIGHBOURS,
    );

  it('keeps every triple the form does not own', () => {
    const output = edit('Cohort');
    expect(output).toContain('Data Office');
    expect(output).toContain('urn:test:licence');
    expect(output).toContain('Health-RI');
    expect(output).toContain('vcard:fn');
  });

  it('keeps the language tag on an unchanged value, and replaces a changed one', () => {
    expect(edit('Cohort')).toContain('"Cohort"@en');
    const changed = edit('Renamed');
    expect(changed).toContain('"Renamed"');
    expect(changed).not.toContain('Cohort');
  });

  it('does not duplicate the rdf:type triple', () => {
    expect(edit('Cohort').match(/dcat:Dataset/g)).toHaveLength(1);
  });
});
