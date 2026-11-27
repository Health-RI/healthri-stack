import { BROWSE_MIN, DROPDOWN_MAX, LIST_MAX, presentationMode } from './presentation-mode';

describe('presentationMode', () => {
  it('lists a handful of options', () => {
    expect(presentationMode({ count: 3, depth: 1, hierarchyShare: 0 })).toBe('list');
    expect(presentationMode({ count: LIST_MAX, depth: 1, hierarchyShare: 0 })).toBe('list');
  });

  it('offers a dropdown from one more than a list holds up to its maximum', () => {
    expect(presentationMode({ count: LIST_MAX + 1, depth: 1, hierarchyShare: 0 })).toBe('dropdown');
    expect(presentationMode({ count: DROPDOWN_MAX, depth: 1, hierarchyShare: 0 })).toBe('dropdown');
  });

  it('asks to search a larger vocabulary', () => {
    expect(presentationMode({ count: DROPDOWN_MAX + 1, depth: 1, hierarchyShare: 0 })).toBe(
      'search',
    );
    expect(presentationMode({ count: 8206, depth: 1, hierarchyShare: 0 })).toBe('search');
  });

  it('never lists a field that takes a typed IRI: radios have nothing to type in', () => {
    expect(presentationMode({ count: 3, depth: 1, hierarchyShare: 0, freeIri: true })).toBe(
      'dropdown',
    );
    expect(
      presentationMode({ count: DROPDOWN_MAX + 1, depth: 1, hierarchyShare: 0, freeIri: true }),
    ).toBe('search');
  });

  it('browses a real tree: deeper than two levels, enough options, most under a parent', () => {
    expect(presentationMode({ count: BROWSE_MIN + 1, depth: 3, hierarchyShare: 0.5 })).toBe(
      'browse',
    );
    expect(presentationMode({ count: 2000, depth: 4, hierarchyShare: 0.9, freeIri: true })).toBe(
      'browse',
    );
  });

  it('does not browse a flat list with a few concepts under a parent (the EU countries)', () => {
    expect(presentationMode({ count: 250, depth: 3, hierarchyShare: 0.05 })).toBe('dropdown');
  });

  it('does not browse a shallow or a small hierarchy', () => {
    expect(presentationMode({ count: 100, depth: 2, hierarchyShare: 0.9 })).toBe('dropdown');
    expect(presentationMode({ count: BROWSE_MIN, depth: 3, hierarchyShare: 0.9 })).toBe('dropdown');
  });
});
