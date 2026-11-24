import { assembleUtc, isIsoDate, readDateTime, splitLocal } from './date-time';

/** A local wall-clock moment as the UTC text the server stores; keeps the tests zone-proof. */
function utcOf(year: number, month: number, day: number, hours = 0, minutes = 0): string {
  return new Date(year, month - 1, day, hours, minutes).toISOString();
}

describe('isIsoDate', () => {
  it.each(['2026-03-01', '2024-02-29', '1999-12-31'])('accepts %s', (text) => {
    expect(isIsoDate(text)).toBe(true);
  });

  it.each(['', '2026-3-1', '2026-02-30', '2025-02-29', '01-03-2026', '2026-03-01T00:00Z'])(
    'rejects %p',
    (text) => {
      expect(isIsoDate(text)).toBe(false);
    },
  );
});

describe('splitLocal', () => {
  it('shows a stored UTC moment in local date and time', () => {
    expect(splitLocal(utcOf(2026, 3, 1, 14, 30))).toEqual({ date: '2026-03-01', time: '14:30' });
  });

  it('gives empty parts for nothing stored, and null for text that is no date-time', () => {
    expect(splitLocal('')).toEqual({ date: '', time: '' });
    expect(splitLocal('next spring')).toBeNull();
    expect(splitLocal('spring 2026')).toBeNull();
    expect(splitLocal('2026-13-45T10:00Z')).toBeNull();
  });
});

describe('assembleUtc', () => {
  it('stores a local date and time as UTC', () => {
    expect(assembleUtc('2026-03-01', '14:30')).toBe(utcOf(2026, 3, 1, 14, 30));
  });

  it('takes an empty time as local midnight, and no date as nothing', () => {
    expect(assembleUtc('2026-03-01', '')).toBe(utcOf(2026, 3, 1));
    expect(assembleUtc('', '14:30')).toBe('');
  });

  it('round-trips with splitLocal', () => {
    const stored = utcOf(2024, 11, 5, 9, 5);
    const local = splitLocal(stored);
    expect(assembleUtc(local?.date ?? '', local?.time ?? '')).toBe(stored);
  });
});

describe('readDateTime', () => {
  it('reads a date for a date field', () => {
    expect(readDateTime('2026-03-01', 'date')).toEqual({
      stored: '2026-03-01',
      local: { date: '2026-03-01', time: '' },
      valid: true,
    });
  });

  it('keeps and flags what is not a date of the field kind, rather than dropping it', () => {
    expect(readDateTime('March 2026', 'date')).toEqual({
      stored: 'March 2026',
      local: { date: '', time: '' },
      valid: false,
    });
    expect(readDateTime('soon', 'dateTime').valid).toBe(false);
    expect(readDateTime('soon', 'dateTime').stored).toBe('soon');
  });

  it('reads a date-time as its local parts', () => {
    expect(readDateTime(utcOf(2026, 3, 1, 8, 0), 'dateTime').local).toEqual({
      date: '2026-03-01',
      time: '08:00',
    });
  });

  it('takes nothing stored as valid', () => {
    expect(readDateTime('', 'dateTime').valid).toBe(true);
  });
});
