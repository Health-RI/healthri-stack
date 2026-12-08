import { parseSparqlResult } from './sparql-result.model';

describe('parseSparqlResult', () => {
  it('parses a SELECT query result into bindings', () => {
    const raw = JSON.stringify({
      head: { vars: ['s', 'p'] },
      results: {
        bindings: [
          {
            s: { type: 'uri', value: 'https://example.org/a' },
            p: { type: 'literal', value: 'x' },
          },
        ],
      },
    });

    expect(parseSparqlResult(raw)).toEqual({
      kind: 'bindings',
      vars: ['s', 'p'],
      bindings: [
        { s: { type: 'uri', value: 'https://example.org/a' }, p: { type: 'literal', value: 'x' } },
      ],
    });
  });

  it('parses an ASK query result into a boolean', () => {
    const raw = JSON.stringify({ head: {}, boolean: true });

    expect(parseSparqlResult(raw)).toEqual({ kind: 'boolean', value: true });
  });

  it('falls back to raw text for a non-JSON response (a CONSTRUCT/DESCRIBE RDF graph)', () => {
    const raw = '<https://example.org/a> <https://example.org/b> "c" .';

    expect(parseSparqlResult(raw)).toEqual({ kind: 'raw', text: raw });
  });

  it('treats JSON with neither bindings nor a boolean as raw text', () => {
    const raw = JSON.stringify({ head: {} });

    expect(parseSparqlResult(raw)).toEqual({ kind: 'raw', text: raw });
  });
});
