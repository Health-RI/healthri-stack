/**
 * ISO 8601 / `xsd:duration` codes (`P3M`, `PT36H`) and the one-number-one-period form
 * `DurationInput` shows them in; ported from fairdata-form's `duration-input.js` (writing a code)
 * and `metadata.validation.codecs.duration_parts` (reading one back). Pure functions, no Angular.
 */

/** The periods a duration is entered in, shortest first, as the original orders its choices. */
export const DURATION_UNITS = ['minutes', 'hours', 'days', 'weeks', 'months', 'years'] as const;

export type DurationUnit = (typeof DURATION_UNITS)[number];

/** A duration as a whole number of one period: 3 months, 36 hours. */
export interface DurationParts {
  readonly number: number;
  readonly unit: DurationUnit;
}

/** What a stored duration code turned out to be. */
export interface DurationReading {
  /** The stored text, unchanged: never dropped, even when it is not a duration at all. */
  readonly code: string;
  /** The code as one number and period, or `null` when it can't be shown that way. */
  readonly parts: DurationParts | null;
  /** Whether the code is an `xsd:duration` at all (empty counts as valid: nothing stored). */
  readonly valid: boolean;
}

// xsd:duration, as the server's validator reads it: P, then years, months, days, and a T with
// hours, minutes, seconds; at least one part, and a T only before a time part. The input is
// user-typed text, but none of these patterns can backtrack badly (see each disable reason).
const XSD_DURATION =
  // eslint-disable-next-line security/detect-unsafe-regex -- each optional group ends in its own letter (Y, M, D, H, S), so a string can match it only one way: no backtracking blow-up, linear in the input.
  /^-?P(?=\d|T\d)(?:\d+Y)?(?:\d+M)?(?:\d+D)?(?:T(?=\d)(?:\d+H)?(?:\d+M)?(?:\d+(?:\.\d+)?S)?)?$/;
// eslint-disable-next-line security/detect-unsafe-regex -- as above: each group ends in its own letter.
const YEAR_MONTH = /^P(?:(\d+)Y)?(?:(\d+)M)?$/;
const DAY = /^P(\d+)D$/;
// eslint-disable-next-line security/detect-unsafe-regex -- as above: each group ends in its own letter.
const HOUR_MINUTE = /^PT(?:(\d+)H)?(?:(\d+)M)?$/;

const MONTHS_PER_YEAR = 12;
const MINUTES_PER_HOUR = 60;
// xsd:duration has no weeks: a week is written as 7 days.
const DAYS_PER_WEEK = 7;

/** Whether `text` is an `xsd:duration` code. */
export function isDuration(text: string): boolean {
  return XSD_DURATION.test(text.trim());
}

/**
 * The code for a whole number of one period (3 months gives `P3M`, 2 weeks `P14D`), or `null`
 * when `number` is not a whole number of at least 1: an incomplete entry is not a duration yet.
 */
export function formatDuration(number: number, unit: DurationUnit): string | null {
  // Past MAX_SAFE_INTEGER (and before it, once weeks are multiplied by 7) `String` writes
  // exponent notation (`1e+21`), which is not a duration code.
  const largest =
    unit === 'weeks'
      ? Math.floor(Number.MAX_SAFE_INTEGER / DAYS_PER_WEEK)
      : Number.MAX_SAFE_INTEGER;
  if (!Number.isInteger(number) || number < 1 || number > largest) {
    return null;
  }
  switch (unit) {
    case 'minutes':
      return `PT${number}M`;
    case 'hours':
      return `PT${number}H`;
    case 'days':
      return `P${number}D`;
    case 'weeks':
      return `P${number * DAYS_PER_WEEK}D`;
    case 'months':
      return `P${number}M`;
    case 'years':
      return `P${number}Y`;
  }
}

/**
 * A code as one number and period. Years and months read as months (`P1Y2M` is 14 months, `P2Y`
 * is 2 years), hours and minutes as minutes (`PT90M` is 90 minutes, `PT2H` is 2 hours), days as
 * days (`P14D` stays 14 days). `null` for an empty code, one that mixes months with days or time
 * (`P1M15D`: a month has no fixed number of days), seconds, a negative duration, or text that is
 * no duration at all.
 */
export function parseDuration(code: string): DurationParts | null {
  const text = code.trim();
  const yearMonth = YEAR_MONTH.exec(text);
  if (yearMonth) {
    const [, years, months] = yearMonth;
    if (years === undefined && months === undefined) {
      return null;
    }
    const total = MONTHS_PER_YEAR * Number(years ?? 0) + Number(months ?? 0);
    if (total > 0 && total % MONTHS_PER_YEAR === 0) {
      return { number: total / MONTHS_PER_YEAR, unit: 'years' };
    }
    return { number: total, unit: 'months' };
  }
  const day = DAY.exec(text);
  if (day) {
    return { number: Number(day[1]), unit: 'days' };
  }
  const hourMinute = HOUR_MINUTE.exec(text);
  if (hourMinute) {
    const [, hours, minutes] = hourMinute;
    if (hours === undefined && minutes === undefined) {
      return null;
    }
    const total = MINUTES_PER_HOUR * Number(hours ?? 0) + Number(minutes ?? 0);
    if (total > 0 && total % MINUTES_PER_HOUR === 0) {
      return { number: total / MINUTES_PER_HOUR, unit: 'hours' };
    }
    return { number: total, unit: 'minutes' };
  }
  return null;
}

/**
 * A stored code read for display, store-then-flag: whatever was stored is kept as `code`, shown as
 * a number and period when it can be (`parts`) and flagged when it is not a duration (`valid`),
 * never silently emptied.
 */
export function readDuration(stored: string): DurationReading {
  const code = stored.trim();
  return {
    code: stored,
    parts: parseDuration(code),
    valid: code === '' || isDuration(code),
  };
}
