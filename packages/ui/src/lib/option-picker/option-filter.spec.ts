import { filterOptions, groupBy, looksLikeIri } from './option-filter';
import type { PickerOption } from './picker-option';

const NETHERLANDS: PickerOption = {
  key: 'http://publications.europa.eu/resource/authority/country/NLD',
  label: 'Netherlands',
  description: 'NLD',
  searchText: 'netherlands nederland holland nld',
};
const BELGIUM: PickerOption = {
  key: 'http://publications.europa.eu/resource/authority/country/BEL',
  label: 'Belgium',
  description: 'BEL',
};

describe('looksLikeIri', () => {
  it('takes a scheme, a colon and text without spaces', () => {
    expect(looksLikeIri('https://w3id.org/dpv#Purpose')).toBe(true);
    expect(looksLikeIri('urn:uuid:1234')).toBe(true);
    expect(looksLikeIri('  https://example.org/x  ')).toBe(true);
  });

  it('does not take plain words, a bare scheme or text with spaces', () => {
    expect(looksLikeIri('Netherlands')).toBe(false);
    expect(looksLikeIri('https:')).toBe(false);
    expect(looksLikeIri('note: see the plan')).toBe(false);
    expect(looksLikeIri('1http://x')).toBe(false);
  });
});

describe('filterOptions', () => {
  const options = [NETHERLANDS, BELGIUM];

  it('offers every option for blank text', () => {
    expect(filterOptions(options, '  ')).toBe(options);
  });

  it('finds an option by its search text, ignoring case', () => {
    expect(filterOptions(options, 'Holland')).toEqual([NETHERLANDS]);
  });

  it('finds an accented label without the accent, and an unaccented one with it', () => {
    const curacao: PickerOption = { key: 'country/CUW', label: 'Curaçao' };
    const zurich: PickerOption = { key: 'city/ZRH', label: 'Zurich' };
    expect(filterOptions([curacao, zurich], 'curacao')).toEqual([curacao]);
    expect(filterOptions([curacao, zurich], 'curaçao')).toEqual([curacao]);
    expect(filterOptions([curacao, zurich], 'zürich')).toEqual([zurich]);
  });

  it('finds an option by its label when it has no search text, and by its description', () => {
    expect(filterOptions(options, 'belg')).toEqual([BELGIUM]);
    expect(filterOptions(options, 'bel')).toEqual([BELGIUM]);
  });

  it('finds nothing for text no option holds', () => {
    expect(filterOptions(options, 'France')).toEqual([]);
  });
});

describe('groupBy', () => {
  it('starts a group wherever the group changes, keeping the order', () => {
    const groups = groupBy(['a1', 'a2', 'b1', 'a3'], (item) => item[0]);
    expect(groups).toEqual([
      { label: 'a', items: ['a1', 'a2'] },
      { label: 'b', items: ['b1'] },
      { label: 'a', items: ['a3'] },
    ]);
  });

  it('puts items without a group in one group with an empty label', () => {
    expect(groupBy([1, 2], () => undefined)).toEqual([{ label: '', items: [1, 2] }]);
  });
});
