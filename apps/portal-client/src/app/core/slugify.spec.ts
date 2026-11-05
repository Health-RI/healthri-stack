import { slugify } from './slugify';

describe('slugify', () => {
  it('lower-cases, hyphenates and drops accents', () => {
    expect(slugify('Aan de slag')).toBe('aan-de-slag');
    expect(slugify('  Wat is een patiënt? ')).toBe('wat-is-een-patient');
  });
});
