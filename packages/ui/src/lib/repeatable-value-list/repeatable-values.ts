// The pure rules of a repeatable list (de-duplication, the per-language cap, rewriting and removing
// a value), shared by its three controls and tested on their own.

/**
 * One value of a repeatable field (a keyword, a description, a landing page URL), the shape the
 * list controls (`TagInput`, `TextBlockList`, `UrlList`) hold and emit.
 */
export interface RepeatableValue {
  readonly value: string;
  /** The value's language tag (`en`, `nl`), for a language-tagged literal; absent otherwise. */
  readonly language?: string;
  /**
   * Why the stored value no longer fits, as the consumer's validator said (store-then-flag: an
   * invalid value is kept and flagged, never dropped). Absent or empty for a valid value.
   */
  readonly errors?: readonly string[];
}

/** A value's identity for de-duplication: its trimmed text, case-insensitive, plus its language. */
export function valueKey(value: string, language?: string | null): string {
  return `${value.trim().toLowerCase()}\u0000${language ?? ''}`;
}

/** Whether the consumer flagged this value. */
export function isInvalid(item: RepeatableValue): boolean {
  return (item.errors?.length ?? 0) > 0;
}

export function invalidCount(values: readonly RepeatableValue[]): number {
  return values.filter(isInvalid).length;
}

/** The typed text as the values it stands for, split on commas (a keyword list pasted at once). */
export function splitOnCommas(text: string): string[] {
  return text.split(',');
}

/** How many values each language holds. */
export function languageCounts(values: readonly RepeatableValue[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const { language } of values) {
    if (language) {
      counts.set(language, (counts.get(language) ?? 0) + 1);
    }
  }
  return counts;
}

/** The languages that already hold `cap` values; none without a cap. */
export function fullLanguages(
  values: readonly RepeatableValue[],
  cap: number | null,
): ReadonlySet<string> {
  if (cap === null) {
    return new Set();
  }
  const full = new Set<string>();
  for (const [language, count] of languageCounts(values)) {
    if (count >= cap) {
      full.add(language);
    }
  }
  return full;
}

export interface AddResult {
  readonly values: readonly RepeatableValue[];
  /** The values that were new; duplicates and values over the language's cap are left out. */
  readonly added: readonly RepeatableValue[];
}

/**
 * Appends each non-empty text as a value in `language`. A duplicate of a value already there (same
 * text ignoring case, same language) is skipped silently, as is anything past the language's cap.
 */
export function addValues(
  values: readonly RepeatableValue[],
  texts: readonly string[],
  language: string | null,
  cap: number | null,
): AddResult {
  const keys = new Set(values.map((item) => valueKey(item.value, item.language)));
  let held = language === null ? 0 : (languageCounts(values).get(language) ?? 0);
  const added: RepeatableValue[] = [];
  for (const text of texts) {
    const value = text.trim();
    const key = valueKey(value, language);
    if (value === '' || keys.has(key) || (language !== null && cap !== null && held >= cap)) {
      continue;
    }
    keys.add(key);
    held += 1;
    added.push(language === null ? { value } : { value, language });
  }
  return { values: [...values, ...added], added };
}

/**
 * The value at `index` rewritten to `text`, keeping its language. Empty text removes it, and so
 * does text another value already holds (in the same language): the list never holds a value
 * twice, as `addValues` guarantees for typed values. The rewritten value drops its old errors:
 * they were about the old text, and the consumer's validator flags the new one again if it has to.
 */
export function rewriteValue(
  values: readonly RepeatableValue[],
  index: number,
  text: string,
): readonly RepeatableValue[] {
  const value = text.trim();
  const edited = values.at(index);
  if (edited === undefined) {
    return values;
  }
  const key = valueKey(value, edited.language ?? null);
  const duplicate = values.some(
    (item, at) => at !== index && valueKey(item.value, item.language ?? null) === key,
  );
  if (value === '' || duplicate) {
    return removeValue(values, index);
  }
  return values.map((item, at) => {
    if (at !== index) {
      return item;
    }
    return item.language === undefined ? { value } : { value, language: item.language };
  });
}

export function removeValue(
  values: readonly RepeatableValue[],
  index: number,
): readonly RepeatableValue[] {
  return values.filter((_, at) => at !== index);
}

/** Every value the consumer did not flag. */
export function withoutInvalid(values: readonly RepeatableValue[]): readonly RepeatableValue[] {
  return values.filter((item) => !isInvalid(item));
}
