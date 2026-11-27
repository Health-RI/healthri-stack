import {
  DURATION_UNITS,
  type DurationUnit,
  formatDuration,
  isDuration,
  parseDuration,
  readDuration,
} from './duration';

describe('formatDuration', () => {
  it.each<[number, DurationUnit, string]>([
    [30, 'minutes', 'PT30M'],
    [36, 'hours', 'PT36H'],
    [3, 'days', 'P3D'],
    [2, 'weeks', 'P14D'],
    [3, 'months', 'P3M'],
    [5, 'years', 'P5Y'],
  ])('writes %i %s as %s', (number, unit, code) => {
    expect(formatDuration(number, unit)).toBe(code);
  });

  it.each([0, -1, 2.5, Number.NaN])('has no code for %p, which is not a whole number >= 1', (n) => {
    expect(formatDuration(n, 'months')).toBeNull();
  });

  it('has no code for a number too large to write out (it would come out as P1e+21M)', () => {
    expect(formatDuration(1e21, 'months')).toBeNull();
    expect(formatDuration(Number.MAX_SAFE_INTEGER, 'days')).not.toBeNull();
    // A week is seven days, so weeks overflow seven times sooner.
    expect(formatDuration(Number.MAX_SAFE_INTEGER, 'weeks')).toBeNull();
  });
});

describe('parseDuration', () => {
  it.each<[string, number, DurationUnit]>([
    ['P3M', 3, 'months'],
    ['P2Y', 2, 'years'],
    ['P1Y2M', 14, 'months'],
    ['P24M', 2, 'years'],
    ['P14D', 14, 'days'],
    ['PT2H', 2, 'hours'],
    ['PT36H', 36, 'hours'],
    ['PT90M', 90, 'minutes'],
    ['PT1H30M', 90, 'minutes'],
    [' P6M ', 6, 'months'],
  ])('reads %s as %i %s', (code, number, unit) => {
    expect(parseDuration(code)).toEqual({ number, unit });
  });

  it.each(['', 'P', 'PT', 'P1M15D', 'P1DT2H', 'PT30S', '-P3M', 'three months', 'P3W'])(
    'cannot show %p as one period',
    (code) => {
      expect(parseDuration(code)).toBeNull();
    },
  );
});

describe('format and parse together', () => {
  it.each(DURATION_UNITS.filter((unit) => unit !== 'weeks'))(
    'round-trips a code written in %s',
    (unit) => {
      for (const number of [1, 5, 7, 11, 13]) {
        const code = formatDuration(number, unit) ?? '';
        const parts = parseDuration(code);
        expect(parts).not.toBeNull();
        expect(formatDuration(parts?.number ?? 0, parts?.unit ?? unit)).toBe(code);
      }
    },
  );

  it('reads weeks back as days, the same code', () => {
    expect(parseDuration(formatDuration(2, 'weeks') ?? '')).toEqual({ number: 14, unit: 'days' });
  });
});

describe('isDuration', () => {
  it.each(['P3M', 'PT36H', 'P1M15D', 'P1DT2H30M', 'PT0.5S', '-P1Y'])('accepts %s', (code) => {
    expect(isDuration(code)).toBe(true);
  });

  it.each(['', 'P', 'PT', 'P1DT', '3 months', 'P3W', 'p3m'])('rejects %p', (code) => {
    expect(isDuration(code)).toBe(false);
  });
});

describe('readDuration', () => {
  it('reads a code it can show as its number and period', () => {
    expect(readDuration('P3M')).toEqual({
      code: 'P3M',
      parts: { number: 3, unit: 'months' },
      valid: true,
    });
  });

  it('keeps a valid code it cannot show as one period, without parts', () => {
    expect(readDuration('P1M15D')).toEqual({ code: 'P1M15D', parts: null, valid: true });
  });

  it('keeps text that is no duration and flags it, rather than dropping it', () => {
    expect(readDuration('about three months')).toEqual({
      code: 'about three months',
      parts: null,
      valid: false,
    });
  });

  it('takes nothing stored as valid', () => {
    expect(readDuration('')).toEqual({ code: '', parts: null, valid: true });
  });
});
