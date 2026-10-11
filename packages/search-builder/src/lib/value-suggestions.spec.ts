import { buildValueSuggestionQuery, parseValueSuggestions } from './value-suggestions';

describe('buildValueSuggestionQuery', () => {
  it('builds a DISTINCT-values query scoped to the given graphs', () => {
    const query = buildValueSuggestionQuery('urn:dct:title', '', [
      'urn:fair-data-point:resources:1',
    ]);

    expect(query).toContain('SELECT DISTINCT ?value WHERE');
    expect(query).toContain('VALUES ?g { <urn:fair-data-point:resources:1> }');
    expect(query).toContain('?resource <urn:dct:title> ?value');
    expect(query).not.toContain('FILTER');
  });

  it('adds an escaped CONTAINS filter for a non-empty prefix', () => {
    const query = buildValueSuggestionQuery('urn:dct:title', 'say "hi"', [
      'urn:fair-data-point:resources:1',
    ]);
    expect(query).toContain(String.raw`FILTER(CONTAINS(LCASE(STR(?value)), LCASE("say \"hi\"")))`);
  });

  it('applies the default and custom LIMIT', () => {
    expect(buildValueSuggestionQuery('urn:dct:title', '', [])).toContain('LIMIT 20');
    expect(buildValueSuggestionQuery('urn:dct:title', '', [], 5)).toContain('LIMIT 5');
  });
});

describe('parseValueSuggestions', () => {
  it('extracts the ?value binding from each row', () => {
    const raw = JSON.stringify({
      results: { bindings: [{ value: { value: 'Alpha' } }, { value: { value: 'Beta' } }] },
    });
    expect(parseValueSuggestions(raw)).toEqual(['Alpha', 'Beta']);
  });

  it('returns an empty list for malformed or empty results', () => {
    expect(parseValueSuggestions('not json')).toEqual([]);
    expect(parseValueSuggestions(JSON.stringify({}))).toEqual([]);
  });
});
