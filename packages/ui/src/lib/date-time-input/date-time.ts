/**
 * `xsd:date` and `xsd:dateTime` values and the native inputs `DateTimeInput` shows them in; ported
 * from fairdata-form's `datetime-local.js`. Storage speaks canonical UTC (`2026-03-01T13:30:00.000Z`);
 * the native date and time inputs speak the browser's local wall clock, so a date-time is split
 * into local parts to show and put back together, in UTC, to store. Pure functions, no Angular.
 */

/** Which datatype the field stores: a plain date, or a date and an optional time. */
export type DateTimeKind = 'date' | 'dateTime';

/** What a native date input and a native time input hold: `YYYY-MM-DD` and `HH:MM`. */
export interface LocalDateTime {
  readonly date: string;
  readonly time: string;
}

/** What a stored value turned out to be. */
export interface DateTimeReading {
  /** The stored text, unchanged: never dropped, even when it is not a date at all. */
  readonly stored: string;
  /** The value as the native inputs show it; empty when it is not readable. */
  readonly local: LocalDateTime;
  /** Whether the stored text is a date (empty counts as valid: nothing stored). */
  readonly valid: boolean;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
// An ISO 8601 date, optionally with a time and a zone: what a stored xsd:dateTime looks like.
// Checked before `Date` parses it, since `Date` reads all kinds of loose text ("spring 2026").
const ISO_DATE_TIME =
  // eslint-disable-next-line security/detect-unsafe-regex -- every optional group starts with its own literal (T, :, ., Z or a sign), so a string can match it only one way: no backtracking blow-up, linear in the input.
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;
const EMPTY: LocalDateTime = { date: '', time: '' };
const MIDNIGHT = '00:00';
const PAD_WIDTH = 2;
const ISO_DATE_LENGTH = 'YYYY-MM-DD'.length;

const pad = (n: number): string => String(n).padStart(PAD_WIDTH, '0');

/** Whether `text` is a real calendar date as `YYYY-MM-DD` (so not `2026-02-30`). */
export function isIsoDate(text: string): boolean {
  const match = ISO_DATE.exec(text);
  if (!match) {
    return false;
  }
  const [, year, month, day] = match.map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

/**
 * A stored date-time (an offset or `Z`) as the browser's local date and time; a bare date as that
 * date with no time. Empty gives empty parts; text that is no date-time, or names a day that does
 * not exist (`2026-02-30`), gives `null`.
 */
export function splitLocal(stored: string): LocalDateTime | null {
  if (stored.trim() === '') {
    return EMPTY;
  }
  const text = stored.trim();
  if (!ISO_DATE_TIME.test(text) || !isIsoDate(text.slice(0, ISO_DATE_LENGTH))) {
    return null;
  }
  // A bare date has no zone and no time. `Date` would read it as UTC midnight and the local
  // getters below would then show the wrong day west of Greenwich, so it is kept as the date it is.
  if (ISO_DATE.test(text)) {
    return { date: text, time: '' };
  }
  const d = new Date(text);
  if (Number.isNaN(d.getTime())) {
    return null;
  }
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

/**
 * A local date and optional time as the UTC date-time to store (`…Z`). No date gives '' (a
 * deliberate clear); no time is local midnight. A date or time that is not a real one (a year of
 * five digits, `2026-02-30`) gives `null`, never '': an invalid entry must not read as a clear.
 */
export function assembleUtc(date: string, time: string): string | null {
  if (date === '') {
    return '';
  }
  if (!isIsoDate(date)) {
    return null;
  }
  const d = new Date(`${date}T${time || MIDNIGHT}`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * A stored value read for display, store-then-flag: whatever was stored is kept, shown in the
 * inputs when it can be, and flagged when it is not a date of the field's kind.
 */
export function readDateTime(stored: string, kind: DateTimeKind): DateTimeReading {
  const text = stored.trim();
  if (text === '') {
    return { stored, local: EMPTY, valid: true };
  }
  if (kind === 'date') {
    return isIsoDate(text)
      ? { stored, local: { date: text, time: '' }, valid: true }
      : { stored, local: EMPTY, valid: false };
  }
  const local = splitLocal(text);
  return local ? { stored, local, valid: true } : { stored, local: EMPTY, valid: false };
}
