import { escapeSparqlStringLiteral, sparqlIriTerm, sparqlTypedLiteral } from './sparql-value';

describe('escapeSparqlStringLiteral', () => {
  it('escapes backslashes, quotes, and control characters', () => {
    expect(escapeSparqlStringLiteral(String.raw`say "hi"\n`)).toBe(String.raw`say \"hi\"\\n`);
    expect(escapeSparqlStringLiteral('line one\nline two')).toBe('line one\\nline two');
    expect(escapeSparqlStringLiteral('a\tb')).toBe('a\\tb');
  });

  it('leaves an already-safe string untouched', () => {
    expect(escapeSparqlStringLiteral('plain value')).toBe('plain value');
  });
});

describe('sparqlIriTerm', () => {
  it('wraps an absolute IRI in angle brackets', () => {
    expect(sparqlIriTerm('http://example.org/thing')).toBe('<http://example.org/thing>');
  });

  it('throws on a relative or malformed value', () => {
    expect(() => sparqlIriTerm('not an iri')).toThrow();
    expect(() => sparqlIriTerm('/relative/path')).toThrow();
  });

  it('escapes a literal > inside the IRI', () => {
    expect(sparqlIriTerm('http://example.org/a>b')).toBe('<http://example.org/a%3Eb>');
  });
});

describe('sparqlTypedLiteral', () => {
  it('emits an escaped literal with its datatype IRI', () => {
    expect(sparqlTypedLiteral('2024-01-01', 'http://www.w3.org/2001/XMLSchema#date')).toBe(
      '"2024-01-01"^^<http://www.w3.org/2001/XMLSchema#date>',
    );
  });
});
