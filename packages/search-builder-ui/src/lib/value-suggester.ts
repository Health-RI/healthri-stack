import type { Observable } from 'rxjs';

/**
 * Looks up the values that really exist for a field (optionally narrowed to those containing
 * `prefix`), so a filter row can offer them instead of making the user guess. Where they come
 * from - one FAIR Data Point's triple store, or a federation of them - is up to the app.
 */
export type ValueSuggester = (fieldPath: string, prefix: string) => Observable<string[]>;
