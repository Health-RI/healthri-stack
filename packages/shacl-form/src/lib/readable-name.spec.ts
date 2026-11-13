import { readableName } from './readable-name';

describe('readableName', () => {
  it('reads a controlled-list code as a word', () => {
    expect(
      readableName('http://publications.europa.eu/resource/authority/access-right/PUBLIC'),
    ).toBe('Public');
    expect(readableName('http://example.org/access-right/NON_PUBLIC')).toBe('Non public');
  });

  it('leaves a short code alone: it is an acronym, not a word', () => {
    expect(readableName('http://publications.europa.eu/resource/authority/data-theme/HEAL')).toBe(
      'HEAL',
    );
  });

  it('splits a camel-case class name into words', () => {
    expect(readableName('http://www.w3.org/ns/dcat#Dataset')).toBe('Dataset');
    expect(readableName('http://www.w3.org/ns/dcat#DataService')).toBe('Data service');
    expect(readableName('urn:e2e:CatalogueThing')).toBe('Catalogue thing');
  });

  it('drops a file extension and keeps a licence code as written', () => {
    expect(readableName('https://spdx.org/licenses/CC-BY-4.0.html')).toBe('CC-BY-4.0');
  });

  it('decodes escapes, and survives a stray percent sign', () => {
    expect(readableName('http://example.org/terms/Open%20access')).toBe('Open access');
    expect(readableName('http://example.org/terms/100%')).toBe('100%');
  });

  it('ignores a trailing slash, and keeps a plain lowercase name as written', () => {
    expect(readableName('https://example.org/themes/health/')).toBe('health');
  });

  it('gives the IRI back when it has no last part', () => {
    expect(readableName('/')).toBe('/');
  });
});
