import {
  Directive,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  linkedSignal,
  model,
  output,
  signal,
} from '@angular/core';
import { outputFromObservable, toObservable } from '@angular/core/rxjs-interop';
import { skip } from 'rxjs';
import { isComposing } from '../ime-composition';
import {
  type RepeatableValue,
  addValues,
  fullLanguages,
  invalidCount,
  isInvalid,
  removeValue,
  rewriteValue,
  valueKey,
  withoutInvalid,
} from './repeatable-values';

/**
 * Whether the entry field holds text that is not part of the value yet: none; text the user is
 * still typing; or text the user left behind by moving focus out of the control. The last is the
 * moment a form shows `FieldSaveStatus`'s `unsaved` Save button (which calls `commit()`); any
 * state but `none` is worth a leave-the-page guard.
 */
export type UncommittedState = 'none' | 'typing' | 'left';

/** The words every list control speaks; the app's to word. */
export interface RepeatableValueListLabels {
  /** The entry field's accessible name: the field's own label, e.g. "Keywords". */
  readonly entry: string;
  /**
   * The entry's hint, e.g. "Add a value". `TagInput` also splits on commas (unless
   * `maxPerLanguage` is 1 or `splitOnCommas` is off), so its hint may say "or several separated by
   * commas"; the other controls never split, and theirs must not.
   */
  readonly placeholder: string;
  /** The language picker's accessible name, e.g. "Language". */
  readonly language: string;
  /** The button that adds the typed text, or rewrites the value under edit, e.g. "Add or update". */
  readonly add: string;
  /** The remove button of one value, e.g. `(value) => \`Remove ${value}\``. */
  readonly remove: (value: string) => string;
  /** The button that drops every flagged value at once, e.g. "Remove 3 invalid items". */
  readonly removeInvalid: (count: number) => string;
}

/** The attribute on each value's focusable element, for the arrow keys and focus after removal. */
const ITEM = 'data-repeatable-item';
/** The attribute on the entry field. */
const ENTRY = 'data-repeatable-entry';

/** Where a navigation key moves from the value at `index`; `null` for any other key. */
function targetIndex(key: string, index: number, last: number): number | null {
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowUp':
      return index - 1;
    case 'ArrowRight':
    case 'ArrowDown':
      return index + 1;
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return null;
  }
}

/**
 * The behaviour of fairdata-form's `tag-input.js`, which drives all three of its list controls
 * (badges, text blocks, URLs): one module there, one base class here, so `TagInput`,
 * `TextBlockList` and `UrlList` differ only in their template and in how typed text becomes
 * values.
 *
 * - Typing text and committing it (Enter, or the add button) appends it as one or more values;
 *   a duplicate (same text ignoring case, same language) is skipped silently.
 * - Clicking a value selects it for editing: its text moves into the entry field and its language
 *   locks; committing rewrites it in place (empty removes it), clicking it again or Escape cancels.
 * - Each value has its own remove button; Backspace or Delete on a focused value removes it too,
 *   and the arrow keys, Home and End move between the values.
 * - With `languages`, a picker beside the entry sets the language of the next value. With
 *   `maxPerLanguage`, a language that holds that many values can't be picked any more.
 * - A value the consumer flagged (`errors`) is marked and keeps its message; with more than one,
 *   a single button removes them all.
 *
 * Purely presentational: the list comes in as `value` and every change leaves as `valueChange`
 * (a two-way `model`), which is the consumer's moment to save. Nothing is fetched or validated
 * here.
 */
@Directive()
export abstract class RepeatableValueList {
  /** Every value of the field, in order. */
  readonly value = model<readonly RepeatableValue[]>([]);
  /** The language tags a value may carry; empty for a field that isn't language-tagged. */
  readonly languages = input<readonly string[]>([]);
  /** The language the picker starts on; the first of `languages` when absent. */
  readonly defaultLanguage = input<string | null>(null);
  /** How many values one language may hold (1 for "one title per language"); no cap when null. */
  readonly maxPerLanguage = input<number | null>(null);
  /** A read-only list: no entry, no editing, no remove buttons. */
  readonly disabled = input(false);

  /**
   * The entry's text was committed: the values it added, or the value an edit rewrote. Empty when
   * nothing changed (only duplicates, or an edit that removed its value).
   */
  readonly committed = output<readonly RepeatableValue[]>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** The id prefix that keeps this control's hint ids unique on the page. */
  private readonly idPrefix = `ui-repeatable-${crypto.randomUUID()}`;
  private readonly injector = inject(Injector);

  /** The entry field's current text. */
  protected readonly entryText = signal('');

  /** The language the user picked (or the default), before the cap is applied. */
  private readonly chosenLanguage = linkedSignal<string | null>(
    () => this.defaultLanguage() ?? this.languages()[0] ?? null,
  );

  /**
   * The value under edit, by its key rather than its index, so an edit survives the consumer
   * passing the same list back as new objects, and ends by itself when that value is gone.
   */
  private readonly editingKey = signal<string | null>(null);

  protected readonly editingIndex = computed(() => {
    const key = this.editingKey();
    if (key === null) {
      return -1;
    }
    return this.value().findIndex((item) => valueKey(item.value, item.language) === key);
  });

  protected readonly editing = computed(() => {
    const index = this.editingIndex();
    return index < 0 ? null : (this.value().at(index) ?? null);
  });

  /** Languages already at their cap; offered but disabled in the picker. */
  protected readonly fullLanguages = computed(() =>
    fullLanguages(this.value(), this.maxPerLanguage()),
  );

  /**
   * The language the picker shows: the edited value's own while editing (locked), else the chosen
   * one, moved to the first language with room once the chosen one fills up.
   */
  protected readonly selectedLanguage = computed((): string | null => {
    const editing = this.editing();
    if (editing) {
      return editing.language ?? null;
    }
    const chosen = this.chosenLanguage();
    const full = this.fullLanguages();
    if (chosen === null || !full.has(chosen)) {
      return chosen;
    }
    return this.languages().find((language) => !full.has(language)) ?? chosen;
  });

  /** Whether a new value can go in at all: not when every language is at its cap. */
  protected readonly canAdd = computed(() => {
    const language = this.selectedLanguage();
    return language === null || !this.fullLanguages().has(language);
  });

  protected readonly invalidCount = computed(() => invalidCount(this.value()));

  /** The entry holds text that would be lost: a new value, or an edit that differs from its value. */
  protected readonly pending = computed(() => {
    const text = this.entryText().trim();
    const editing = this.editing();
    return editing ? text !== editing.value.trim() : text !== '';
  });

  /** Focus moved out of the control while text was pending; reset whenever `pending` flips. */
  private readonly left = linkedSignal({ source: this.pending, computation: () => false });

  protected readonly uncommitted = computed((): UncommittedState => {
    if (!this.pending()) {
      return 'none';
    }
    return this.left() ? 'left' : 'typing';
  });

  /** Every change of `uncommitted` (not its starting `none`). */
  readonly uncommittedChange = outputFromObservable(toObservable(this.uncommitted).pipe(skip(1)));

  /** The entry's text as the values it stands for; `TagInput` splits on commas, the others don't. */
  protected abstract split(text: string): string[];

  /** Whether this Enter commits: a single-line entry commits on Enter, a text block on Ctrl/Cmd+Enter. */
  protected abstract commitsOn(event: KeyboardEvent): boolean;

  /**
   * Commits the entry's text: rewrites the value under edit, or adds the typed values. Public so a
   * form can call it from `FieldSaveStatus`'s Save button (`(commit)="keywords.commit()"`).
   */
  commit(): void {
    if (this.disabled()) {
      return;
    }
    const index = this.editingIndex();
    if (index >= 0) {
      this.commitEdit(index);
      return;
    }
    if (!this.canAdd()) {
      return;
    }
    const texts = this.split(this.entryText())
      .map((text) => text.trim())
      .filter((text) => text !== '');
    if (texts.length === 0) {
      this.entryText.set('');
      return;
    }
    const { values, added } = addValues(
      this.value(),
      texts,
      this.selectedLanguage(),
      this.maxPerLanguage(),
    );
    this.entryText.set('');
    if (added.length > 0) {
      this.value.set(values);
    }
    this.committed.emit(added);
    this.focusEntry();
  }

  /** Selects a value for editing, or cancels the edit when it is the one already selected. */
  protected toggleEdit(index: number): void {
    if (this.disabled()) {
      return;
    }
    if (index === this.editingIndex()) {
      this.cancelEdit();
      return;
    }
    const item = this.value().at(index);
    if (item === undefined) {
      return;
    }
    this.editingKey.set(valueKey(item.value, item.language));
    this.entryText.set(item.value);
    this.focusEntry();
  }

  protected remove(index: number): void {
    if (this.disabled()) {
      return;
    }
    if (index === this.editingIndex()) {
      this.cancelEdit();
    }
    const remaining = removeValue(this.value(), index);
    this.value.set(remaining);
    if (remaining.length === 0) {
      this.focusEntry();
    } else {
      this.focusItem(Math.min(Math.max(index - 1, 0), remaining.length - 1));
    }
  }

  protected removeAllInvalid(): void {
    if (this.disabled()) {
      return;
    }
    const editing = this.editing();
    if (editing !== null && isInvalid(editing)) {
      this.cancelEdit();
    }
    this.value.set(withoutInvalid(this.value()));
    this.focusEntry();
  }

  protected onEntryInput(event: Event): void {
    this.entryText.set((event.target as HTMLInputElement | HTMLTextAreaElement).value);
  }

  protected onLanguageChange(event: Event): void {
    this.chosenLanguage.set((event.target as HTMLSelectElement).value);
  }

  protected onEntryKeydown(event: KeyboardEvent): void {
    if (isComposing(event)) {
      return;
    }
    if (event.key === 'Enter' && this.commitsOn(event)) {
      event.preventDefault();
      this.commit();
      return;
    }
    if (event.key === 'Escape' && this.editingIndex() >= 0) {
      event.preventDefault();
      const index = this.editingIndex();
      this.cancelEdit();
      this.focusItem(index);
      return;
    }
    const field = event.target as HTMLInputElement | HTMLTextAreaElement;
    if (
      event.key === 'Backspace' &&
      field.value === '' &&
      this.editingIndex() < 0 &&
      this.value().length > 0
    ) {
      // The first Backspace only moves to the last value; a second one removes it. Removing at
      // once would save a deletion the user may not have meant.
      event.preventDefault();
      this.focusItem(this.value().length - 1);
    }
  }

  /** Leaving the control (not for its own picker or buttons) with pending text marks it left. */
  protected onEntryFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget as Node | null;
    if (next !== null && this.host.nativeElement.contains(next)) {
      return;
    }
    if (this.pending()) {
      this.left.set(true);
    }
  }

  /** The arrow keys, Home and End move between values; Backspace and Delete remove one. */
  protected onItemKeydown(event: KeyboardEvent, index: number): void {
    if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      this.remove(index);
      return;
    }
    const last = this.value().length - 1;
    const next = targetIndex(event.key, index, last);
    if (next !== null) {
      event.preventDefault();
      this.focusItem(Math.min(Math.max(next, 0), last));
    }
  }

  /** The id of a flagged value's messages, which its button is described by. */
  protected hintId(index: number): string {
    return `${this.idPrefix}-hint-${index}`;
  }

  /** Whether the consumer flagged this value; for the templates. */
  protected isInvalid(item: RepeatableValue): boolean {
    return isInvalid(item);
  }

  private commitEdit(index: number): void {
    const text = this.entryText().trim();
    const before = this.value().at(index);
    this.editingKey.set(null);
    this.entryText.set('');
    if (before !== undefined && text !== before.value.trim()) {
      const held = this.value().length;
      const values = rewriteValue(this.value(), index, text);
      this.value.set(values);
      // A removal (emptied, or the text another value already holds) rewrote nothing.
      const rewritten = values.length < held ? undefined : values.at(index);
      this.committed.emit(rewritten === undefined ? [] : [rewritten]);
    } else {
      this.committed.emit([]);
    }
    this.focusEntry();
  }

  private cancelEdit(): void {
    this.editingKey.set(null);
    this.entryText.set('');
  }

  private focusEntry(): void {
    this.focusAfterRender(`[${ENTRY}]`);
  }

  private focusItem(index: number): void {
    this.focusAfterRender(`[${ITEM}="${index}"]`);
  }

  private focusAfterRender(selector: string): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), {
      injector: this.injector,
    });
  }
}
