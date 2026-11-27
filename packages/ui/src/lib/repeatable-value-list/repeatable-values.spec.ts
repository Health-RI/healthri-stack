import {
  type RepeatableValue,
  addValues,
  fullLanguages,
  invalidCount,
  languageCounts,
  removeValue,
  rewriteValue,
  splitOnCommas,
  valueKey,
  withoutInvalid,
} from './repeatable-values';

const KEYWORDS: readonly RepeatableValue[] = [
  { value: 'cardiology', language: 'en' },
  { value: 'cardiologie', language: 'nl' },
  { value: 'heart failure', language: 'en' },
];

describe('repeatable values', () => {
  it('keys a value by its trimmed, case-insensitive text and its language', () => {
    expect(valueKey(' Cardiology ', 'en')).toBe(valueKey('cardiology', 'en'));
    expect(valueKey('cardiology', 'en')).not.toBe(valueKey('cardiology', 'nl'));
    expect(valueKey('cardiology')).toBe(valueKey('cardiology', null));
  });

  it('splits typed text on commas', () => {
    expect(splitOnCommas('cohort, registry,biobank')).toEqual(['cohort', ' registry', 'biobank']);
  });

  it('counts the values per language and finds the full ones', () => {
    expect(languageCounts(KEYWORDS)).toEqual(
      new Map([
        ['en', 2],
        ['nl', 1],
      ]),
    );
    expect(fullLanguages(KEYWORDS, 2)).toEqual(new Set(['en']));
    expect(fullLanguages(KEYWORDS, 1)).toEqual(new Set(['en', 'nl']));
    expect(fullLanguages(KEYWORDS, null)).toEqual(new Set());
  });

  it('adds trimmed values and skips empty ones and duplicates, in any case', () => {
    const { values, added } = addValues(
      KEYWORDS,
      [' registry ', '', 'Cardiology', 'registry'],
      'en',
      null,
    );
    expect(added).toEqual([{ value: 'registry', language: 'en' }]);
    expect(values).toEqual([...KEYWORDS, { value: 'registry', language: 'en' }]);
  });

  it('adds the same text in another language', () => {
    expect(addValues(KEYWORDS, ['cardiology'], 'de', null).added).toEqual([
      { value: 'cardiology', language: 'de' },
    ]);
  });

  it('adds a value without a language when the field has none', () => {
    expect(addValues([], ['cohort'], null, null).added).toEqual([{ value: 'cohort' }]);
  });

  it('stops adding once the language is at its cap', () => {
    expect(addValues(KEYWORDS, ['hartfalen', 'cohort'], 'nl', 2).added).toEqual([
      { value: 'hartfalen', language: 'nl' },
    ]);
    expect(addValues(KEYWORDS, ['registry'], 'en', 2).added).toEqual([]);
  });

  it('rewrites a value in place, keeping its language and dropping its old errors', () => {
    const flagged: RepeatableValue[] = [{ value: 'cardio logy', language: 'en', errors: ['Typo'] }];
    expect(rewriteValue(flagged, 0, ' cardiology ')).toEqual([
      { value: 'cardiology', language: 'en' },
    ]);
  });

  it('removes a value rewritten to text another value in its language already holds', () => {
    const values: readonly RepeatableValue[] = [
      { value: 'cohort study', language: 'en' },
      { value: 'heart failure', language: 'en' },
      { value: 'heart failure', language: 'nl' },
    ];
    expect(rewriteValue(values, 0, 'heart failure')).toEqual([values[1], values[2]]);
    // The same text in another language is a different value.
    expect(rewriteValue(values, 0, 'hartfalen')).toHaveLength(3);
  });

  it('removes a value rewritten to nothing', () => {
    expect(rewriteValue(KEYWORDS, 1, '  ')).toEqual([KEYWORDS[0], KEYWORDS[2]]);
  });

  it('removes a value by index', () => {
    expect(removeValue(KEYWORDS, 0)).toEqual([KEYWORDS[1], KEYWORDS[2]]);
  });

  it('counts and drops the flagged values', () => {
    const values: RepeatableValue[] = [
      { value: 'cohort' },
      { value: 'P1Y', errors: ['Not a keyword'] },
      { value: 'x', errors: [] },
      { value: '42', errors: ['Not a keyword'] },
    ];
    expect(invalidCount(values)).toBe(2);
    expect(withoutInvalid(values)).toEqual([{ value: 'cohort' }, { value: 'x', errors: [] }]);
  });
});
