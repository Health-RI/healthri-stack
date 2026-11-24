import { TestBed } from '@angular/core/testing';
import type { PropertyShape } from '@health-ri/shacl-form';
import { ResourceSubjectService } from './resource-subject.service';

const DATASET = 'http://www.w3.org/ns/dcat#Dataset';
const IDENTIFIER = 'http://purl.org/dc/terms/identifier';
const DOI = '10.5281/zenodo.1234567';
const DOI_IRI = `https://doi.org/${DOI}`;
const ASSIGNED = 'urn:uuid:11111111-1111-4111-8111-111111111111';

const identifierShape = { path: IDENTIFIER } as PropertyShape;

describe('ResourceSubjectService', () => {
  const service = TestBed.inject(ResourceSubjectService);

  it('assigns a fresh urn:uuid IRI each time', () => {
    const first = service.assign();
    expect(first).toMatch(/^urn:uuid:[0-9a-f-]{36}$/);
    expect(service.assign()).not.toBe(first);
  });

  it('offers a persistent identifier for datasets only', () => {
    expect(service.acceptsPid(DATASET)).toBe(true);
    expect(service.acceptsPid('http://www.w3.org/ns/dcat#Catalog')).toBe(false);
    expect(service.acceptsPid(null)).toBe(false);
  });

  describe('readPid', () => {
    it('treats empty input as no identifier, without an error', () => {
      expect(service.readPid('  ')).toEqual({ pid: null, schemeLabel: null, error: null });
    });

    it('turns every written form of one DOI into the same canonical IRI', () => {
      for (const input of [DOI, `doi:${DOI}`, `http://dx.doi.org/${DOI}`, DOI_IRI]) {
        const entry = service.readPid(input);
        expect(entry.pid?.canonicalIri).toBe(DOI_IRI);
        expect(entry.schemeLabel).toBe('DOI');
        expect(entry.error).toBeNull();
      }
    });

    it.each([
      ['ark:/12345/x6np1wh8k', 'ARK', 'https://n2t.net/ark:/12345/x6np1wh8k'],
      ['21.T11148/abc123', 'Handle', 'https://hdl.handle.net/21.t11148/abc123'],
      ['urn:nbn:nl:ui:13-abc', 'URN:NBN', 'urn:nbn:nl:ui:13-abc'],
      ['https://w3id.org/health-ri/ds/1', 'w3id', 'https://w3id.org/health-ri/ds/1'],
    ])('recognises %s as a %s', (input, label, iri) => {
      const entry = service.readPid(input);
      expect(entry.schemeLabel).toBe(label);
      expect(entry.pid?.canonicalIri).toBe(iri);
    });

    it('explains which identifiers are supported when the input is not one', () => {
      const entry = service.readPid('zenodo 7654321');
      expect(entry.pid).toBeNull();
      expect(entry.error).toContain('DOI (10.5281/zenodo.1234567)');
      expect(entry.error).toContain('ARK');
      expect(entry.error).toContain('w3id');
    });
  });

  describe('subjectIri', () => {
    it('is the identifier when one was entered', () => {
      expect(service.subjectIri(service.readPid(DOI), ASSIGNED)).toBe(DOI_IRI);
    });

    it.each(['', 'nope'])('falls back to the assigned IRI for %j', (input) => {
      expect(service.subjectIri(service.readPid(input), ASSIGNED)).toBe(ASSIGNED);
    });
  });

  describe('withPidIdentifier', () => {
    const entry = service.readPid(DOI);

    it('enters the identifier as written for people when the field is empty', () => {
      expect(service.withPidIdentifier({ [IDENTIFIER]: [''] }, [identifierShape], entry)).toEqual({
        [IDENTIFIER]: [DOI],
      });
    });

    it('never replaces an identifier the person typed', () => {
      const values = { [IDENTIFIER]: ['my-own-id'] };
      expect(service.withPidIdentifier(values, [identifierShape], entry)).toBe(values);
    });

    it('leaves the values alone when the schema has no identifier field', () => {
      const values = {};
      expect(service.withPidIdentifier(values, [], entry)).toBe(values);
    });

    it('leaves the values alone without an identifier', () => {
      const values = {};
      expect(service.withPidIdentifier(values, [identifierShape], service.readPid(''))).toBe(
        values,
      );
    });
  });
});
