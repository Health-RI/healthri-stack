import type { ResourceView, ViewRow, ViewValue } from '@health-ri/shacl-form';
import { TestBed } from '@angular/core/testing';
import { KeyFactsService } from './key-facts';

const keyFactsOf = (view: ResourceView, subjectIri: string | null = null) =>
  TestBed.inject(KeyFactsService).of(view, subjectIri);

const value = (text: string, iri: string | null = null): ViewValue => ({
  text,
  iri,
  details: [],
  nested: false,
});

const row = (path: string, ...values: ViewValue[]): ViewRow => ({
  path,
  label: path,
  values,
});

const viewOf = (...rows: ViewRow[]): ResourceView => ({ types: [], rows });

const LICENSE = 'http://purl.org/dc/terms/license';
const ACCESS = 'http://purl.org/dc/terms/accessRights';
const PUBLISHER = 'http://purl.org/dc/terms/publisher';

describe('KeyFactsService', () => {
  it('always shows licence and access, with nothing in them when the record is silent', () => {
    const facts = keyFactsOf(viewOf(row('http://purl.org/dc/terms/title', value('A title'))));

    expect(facts.map((fact) => fact.label)).toEqual(['Licence', 'Access']);
    expect(facts.every((fact) => fact.values.length === 0)).toBe(true);
  });

  it('gives what the record says about each fact, in a fixed order', () => {
    const facts = keyFactsOf(
      viewOf(
        row(PUBLISHER, value('Health-RI')),
        row(ACCESS, value('Public', 'http://example.org/PUBLIC')),
        row(LICENSE, value('CC-BY-4.0', 'http://example.org/cc-by')),
      ),
    );

    expect(facts.map((fact) => fact.label)).toEqual(['Licence', 'Access', 'Publisher']);
    expect(facts[0]?.values.map((v) => v.text)).toEqual(['CC-BY-4.0']);
    expect(facts[1]?.values[0]?.iri).toBe('http://example.org/PUBLIC');
  });

  it('leaves out an optional fact the record does not give', () => {
    const labels = keyFactsOf(viewOf(row(LICENSE, value('MIT')))).map((fact) => fact.label);
    expect(labels).not.toContain('Publisher');
    expect(labels).not.toContain('Contact');
  });

  it('keeps every value of a fact that has several', () => {
    const facts = keyFactsOf(viewOf(row(PUBLISHER, value('A'), value('B'))));
    expect(facts.find((fact) => fact.label === 'Publisher')?.values).toHaveLength(2);
  });
});

describe('KeyFactsService persistent identifier', () => {
  it.each([
    [
      'https://doi.org/10.5281/zenodo.1',
      'DOI',
      '10.5281/zenodo.1',
      'https://doi.org/10.5281/zenodo.1',
    ],
    [
      'https://n2t.net/ark:/12345/x6np1wh8k',
      'ARK',
      'ark:/12345/x6np1wh8k',
      'https://n2t.net/ark:/12345/x6np1wh8k',
    ],
    [
      'urn:nbn:nl:ui:13-abc',
      'URN:NBN',
      'urn:nbn:nl:ui:13-abc',
      'https://nbn-resolving.org/urn:nbn:nl:ui:13-abc',
    ],
  ])('puts %s first, labelled %s, linking to where it resolves', (subject, label, text, link) => {
    const [first] = keyFactsOf(viewOf(), subject);
    expect(first.label).toBe(label);
    expect(first.values).toEqual([{ text, iri: link, details: [], nested: false }]);
  });

  it.each([null, 'urn:uuid:11111111-1111-4111-8111-111111111111'])(
    'shows no identifier fact for %s',
    (subjectIri) => {
      expect(keyFactsOf(viewOf(), subjectIri).map((fact) => fact.label)).toEqual([
        'Licence',
        'Access',
      ]);
    },
  );
});
