import { BROWSE_MIN, DROPDOWN_MAX, LIST_MAX, presentationMode } from './presentation-mode';

describe('presentationMode', () => {
  it('lists a handful of options', () => {
    expect(presentationMode(3, 1, 0)).toBe('list');
    expect(presentationMode(LIST_MAX, 1, 0)).toBe('list');
  });

  it('offers a dropdown from one more than a list holds up to its maximum', () => {
    expect(presentationMode(LIST_MAX + 1, 1, 0)).toBe('dropdown');
    expect(presentationMode(DROPDOWN_MAX, 1, 0)).toBe('dropdown');
  });

  it('asks to search a larger vocabulary', () => {
    expect(presentationMode(DROPDOWN_MAX + 1, 1, 0)).toBe('search');
    expect(presentationMode(8206, 1, 0)).toBe('search');
  });

  it('never lists a field that takes a typed IRI: radios have nothing to type in', () => {
    expect(presentationMode(3, 1, 0, true)).toBe('dropdown');
    expect(presentationMode(DROPDOWN_MAX + 1, 1, 0, true)).toBe('search');
  });

  it('browses a real tree: deeper than two levels, enough options, most under a parent', () => {
    expect(presentationMode(BROWSE_MIN + 1, 3, 0.5)).toBe('browse');
    expect(presentationMode(2000, 4, 0.9, true)).toBe('browse');
  });

  it('does not browse a flat list with a few concepts under a parent (the EU countries)', () => {
    expect(presentationMode(250, 3, 0.05)).toBe('dropdown');
  });

  it('does not browse a shallow or a small hierarchy', () => {
    expect(presentationMode(100, 2, 0.9)).toBe('dropdown');
    expect(presentationMode(BROWSE_MIN, 3, 0.9)).toBe('dropdown');
  });
});
