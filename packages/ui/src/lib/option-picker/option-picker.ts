import {
  Component,
  ElementRef,
  computed,
  inject,
  input,
  linkedSignal,
  model,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Button } from '../button/button';
import { Checkbox } from '../checkbox/checkbox';
import { OptionChip, type OptionChipLabels } from '../option-chip/option-chip';
import { OptionTree, type OptionTreeLabels, type TreeNode } from '../option-tree/option-tree';
import { TextField } from '../text-field/text-field';
import { type OptionGroup, filterOptions, groupBy, looksLikeIri } from './option-filter';
import type { PickerOption } from './picker-option';
import type { PresentationMode } from './presentation-mode';

/** Every word the picker shows or announces, including its chips' and its tree's; the app's to word. */
export interface OptionPickerLabels extends OptionChipLabels, OptionTreeLabels {
  /** The input of a `dropdown`, e.g. "Choose or type to filter…". */
  readonly placeholder: string;
  /** The input of a `search` or `browse`, e.g. "Type to search…". */
  readonly searchPlaceholder: string;
  /** The input of a field that takes a typed IRI, e.g. "Search or enter IRI". */
  readonly iriPlaceholder: string;
  /** The listbox with nothing left to offer, e.g. "No matches." */
  readonly noMatches: string;
  /** The listbox while the consumer's search runs and nothing is shown yet, e.g. "Searching…". */
  readonly searching: string;
  /** The button under a one-value `list` that unchecks its radio, e.g. "Clear choice". */
  readonly clearChoice: string;
  /** The button that shows the tree in `browse`, e.g. "Browse". */
  readonly browse: string;
}

/** An option in the listbox with its place in the flat order the arrow keys step through. */
interface ListedOption {
  readonly option: PickerOption;
  readonly index: number;
}

/** The listbox's height cap (`max-block-size` in the stylesheet), for choosing to open upward. */
const LISTBOX_MAX_REM = 20;

/**
 * Choosing values from a controlled vocabulary: the user picks a label ("Netherlands") and the
 * answer holds its key (the concept IRI). Ported from fairdata-form's option picker
 * (`uxmapper/widgets/vocabulary.html`, `option-picker.js`, `_option-picker.scss`).
 *
 * One control, four presentations, chosen by the `mode` input (see `presentationMode()` for the
 * rule the original derives it with; the picker never computes it):
 *
 * - `list`: every option as a native checkbox, or a radio for one value. An optional one-value
 *   list with a choice gets a "Clear choice" button, since a radio cannot be unchecked.
 * - `dropdown`: a combobox listing every `options` entry and filtering them while the user types.
 * - `search`: a combobox the consumer fills. The picker emits `searchChange` with the typed text
 *   on every keystroke and shows the `options` it is given as the matches, from
 *   `minSearchLength` characters on, with `loading` and "No matches." states. Debouncing and
 *   cancelling stale requests are the consumer's job (as with `Dropdown`): the picker has no
 *   timers.
 * - `browse`: `search`, plus a Browse button that shows the vocabulary's `tree` (`OptionTree`)
 *   under the input; opening an unloaded branch emits `expand` with its key.
 *
 * `multiple` values show as chips under the input (`OptionChip`), and a chosen option leaves the
 * listbox. A single value shows its label in the input, like a select; emptying the input and
 * leaving it clears the value, other text gives way to the chosen label again.
 *
 * With `freeIri`, text with the shape of an IRI is offered first in the listbox (with an "IRI"
 * badge) when no option holds it, and Enter takes it. Its chip can be edited again: a click puts
 * the IRI back in the input and the next pick replaces it.
 *
 * Purely presentational: `selected` (a two-way `model`) holds the chosen options with their
 * labels, since a search's matches do not hold every chosen value; `valueChange` emits the keys
 * to store after every change the user makes. Saving, validating and resolving labels are the
 * consumer's.
 *
 * Keyboard per the WAI-ARIA combobox pattern: ArrowDown/ArrowUp open the listbox and move the
 * active option (`aria-activedescendant`, the focus stays in the input), Enter picks it, Escape
 * closes. The `list` is native radios and checkboxes; the tree follows the APG tree view.
 */
@Component({
  selector: 'ui-option-picker',
  imports: [Button, Checkbox, OptionChip, OptionTree, TextField],
  templateUrl: './option-picker.html',
  styleUrl: './option-picker.scss',
  host: { '(focusout)': 'onFocusout($event)' },
})
export class OptionPicker {
  readonly mode = input.required<PresentationMode>();
  readonly multiple = input(false);
  /**
   * In `list` and `dropdown`, every option the field offers; in `search` and `browse`, the matches
   * for the text last emitted by `searchChange`.
   */
  readonly options = input<readonly PickerOption[]>([]);
  /** The top level of the vocabulary's hierarchy, for `browse`. */
  readonly tree = input<readonly TreeNode[]>([]);
  /** The chosen options, in their stored order. */
  readonly selected = model<readonly PickerOption[]>([]);
  readonly labels = input.required<OptionPickerLabels>();
  /** The field's accessible name, e.g. "Theme"; unused when `ariaLabelledby` is set. */
  readonly label = input.required<string>();
  /** The id of a visible label elsewhere on the page, which then names the control. */
  readonly ariaLabelledby = input<string | null>(null);
  /** Offer typed text with the shape of an IRI as a value of its own. */
  readonly freeIri = input(false);
  /** The consumer's search is running (`search`, `browse`). */
  readonly loading = input(false);
  /** How many characters a search needs before the listbox opens. */
  readonly minSearchLength = input(2);
  /** A required one-value `list` offers no "Clear choice". */
  readonly required = input(false);
  readonly disabled = input(false);
  /** The field's value is invalid (the consumer's validation): the control's edge turns red. */
  readonly invalid = input(false);
  /** Per chosen key, the message the consumer's validation gave for that value. */
  readonly valueErrors = input<Readonly<Partial<Record<string, string>>>>({});

  /** The keys to store, after every change the user makes. */
  readonly valueChange = output<readonly string[]>();
  /** The trimmed text typed into a `search` or `browse` input. */
  readonly searchChange = output<string>();
  /** A tree branch was opened before its children were loaded. */
  readonly expand = output<string>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly input = viewChild<ElementRef<HTMLInputElement>>('input');

  private readonly idPrefix = `ui-option-picker-${crypto.randomUUID()}`;
  protected readonly listboxId = `${this.idPrefix}-listbox`;
  protected readonly treeId = `${this.idPrefix}-tree`;
  protected readonly radioName = `${this.idPrefix}-radio`;

  /** The input's text: a one-value field's chosen label, until the user types. */
  protected readonly text = linkedSignal<string | null, string>({
    source: () => (this.multiple() ? null : (this.selected()[0]?.label ?? '')),
    computation: (label, previous) => label ?? previous?.value ?? '',
  });
  /** The user typed since the last pick: a search opens on typed text, not on a chosen label. */
  private readonly typed = signal(false);
  /** The user asked for the listbox; it shows when there is also something to show. */
  private readonly expanded = signal(false);
  protected readonly above = signal(false);
  /** The key of the typed-IRI chip whose text is back in the input. */
  protected readonly editing = signal<string | null>(null);
  protected readonly browsing = signal(false);

  protected readonly isSearch = computed(
    () => this.mode() === 'search' || this.mode() === 'browse',
  );

  /** The chosen keys; the chip being edited does not count, its IRI is what the input holds. */
  protected readonly chosenKeys = computed(
    () =>
      new Set(
        this.selected()
          .map((option) => option.key)
          .filter((key) => key !== this.editing()),
      ),
  );
  protected readonly selectedKeys = computed(() => this.selected().map((option) => option.key));

  private readonly unchangedEdit = computed(() => this.editing() === this.text().trim());

  /** Every option shown while a one-value dropdown still shows its chosen label. */
  private readonly filterText = computed(() => {
    const text = this.text();
    return !this.multiple() && text === (this.selected()[0]?.label ?? '') ? '' : text;
  });

  /** The options the listbox offers: not withdrawn, not chosen already (multiple), matching. */
  private readonly listed = computed(() => {
    const candidates = this.isSearch()
      ? this.options()
      : filterOptions(this.options(), this.filterText());
    const chosen = this.chosenKeys();
    return candidates.filter(
      (option) => !option.deprecated && !(this.multiple() && chosen.has(option.key)),
    );
  });

  /** The typed text as an IRI of its own, while it has that shape and nothing holds it. */
  protected readonly iriOption = computed((): PickerOption | null => {
    const text = this.text().trim();
    if (!this.freeIri() || !looksLikeIri(text) || this.unchangedEdit()) {
      return null;
    }
    const held =
      this.chosenKeys().has(text) || this.options().some((option) => option.key === text);
    return held ? null : { key: text, label: text, free: true };
  });

  /** Everything the arrow keys step through, in order: the typed IRI first. */
  private readonly visible = computed(() => {
    const iri = this.iriOption();
    return iri ? [iri, ...this.listed()] : this.listed();
  });

  protected readonly groups = computed((): readonly OptionGroup<ListedOption>[] => {
    const offset = this.iriOption() ? 1 : 0;
    const listed = this.listed().map((option, index) => ({ option, index: index + offset }));
    return groupBy(listed, (entry) => entry.option.group);
  });

  protected readonly listGroups = computed(() =>
    groupBy(
      this.options().filter((option) => !option.deprecated),
      (option) => option.group,
    ),
  );

  private readonly listKeys = computed(() =>
    this.listGroups().flatMap((group) => group.items.map((option) => option.key)),
  );

  /** Chosen values a `list` does not offer (unknown or withdrawn): chips, so they stay removable. */
  protected readonly extraChips = computed(() => {
    const offered = new Set(this.listKeys());
    return this.selected().filter((option) => !offered.has(option.key));
  });

  protected readonly activeIndex = linkedSignal({ source: this.visible, computation: () => -1 });
  protected readonly activeId = computed(() =>
    this.open() && this.activeIndex() >= 0 ? this.optionId(this.activeIndex()) : null,
  );

  private readonly canOpen = computed(() => {
    if (this.disabled() || this.unchangedEdit()) {
      return false;
    }
    if (this.isSearch()) {
      return this.typed() && this.text().trim().length >= this.minSearchLength();
    }
    return this.options().length > 0 || this.iriOption() !== null;
  });

  protected readonly open = computed(() => this.expanded() && this.canOpen());

  /** The line the listbox shows when it offers nothing: searching, or no matches. */
  protected readonly status = computed(() => {
    if (this.visible().length > 0) {
      return null;
    }
    return this.isSearch() && this.loading() ? this.labels().searching : this.labels().noMatches;
  });

  protected readonly placeholder = computed(() => {
    const labels = this.labels();
    if (this.freeIri()) {
      return labels.iriPlaceholder;
    }
    return this.isSearch() ? labels.searchPlaceholder : labels.placeholder;
  });

  /** A one-value field's chosen option, struck through in the input when withdrawn. */
  protected readonly chosenDeprecated = computed(
    () => !this.multiple() && this.selected()[0]?.deprecated === true,
  );

  /** The id of a `list` option's radio or checkbox; keys are IRIs, so they are not ids themselves. */
  protected choiceId(option: PickerOption): string {
    return `${this.idPrefix}-choice-${this.listKeys().indexOf(option.key)}`;
  }

  protected optionId(index: number): string {
    return `${this.listboxId}-${index}`;
  }

  /** The native tooltip: the label, its description, and the IRI on a line of its own. */
  protected optionTitle(option: PickerOption): string {
    const { label, description, key } = option;
    return `${description ? `${label} (${description})` : label}\n${key}`;
  }

  protected onInput(event: Event): void {
    const text = (event.target as HTMLInputElement).value;
    this.text.set(text);
    this.typed.set(true);
    if (this.isSearch()) {
      this.searchChange.emit(text.trim());
    }
    this.show();
  }

  /** A multi-value dropdown opens on focus; a one-value field selects its label to type over. */
  protected onFocus(): void {
    if (!this.multiple()) {
      this.input()?.nativeElement.select();
    } else if (this.mode() === 'dropdown' && this.editing() === null) {
      this.show();
    }
  }

  /** Leaving a one-value field: empty clears the value, other text gives way to the chosen label. */
  protected onBlur(): void {
    this.close();
    if (this.multiple()) {
      return;
    }
    // A valid IRI typed into a field that takes one is a value, not text to throw away on leaving.
    const typedIri = this.typed() ? this.iriOption() : null;
    this.typed.set(false);
    if (typedIri !== null) {
      this.text.set(typedIri.label);
      this.commit([typedIri]);
    } else if (this.text().trim() === '' && this.selected().length > 0) {
      this.commit([]);
    } else {
      this.text.set(this.selected()[0]?.label ?? '');
    }
  }

  protected onKeydown(event: KeyboardEvent): void {
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        event.preventDefault();
        if (!this.open()) {
          if (!this.canOpen()) {
            return;
          }
          this.show();
        }
        this.moveActive(event.key === 'ArrowDown' ? 1 : -1);
        break;
      case 'Enter': {
        event.preventDefault();
        const active = this.open() ? this.visible()[this.activeIndex()] : undefined;
        const option = active ?? this.iriOption();
        if (option) {
          this.pick(option);
        }
        break;
      }
      case 'Escape':
        // Consume the key only when it closes something here; otherwise a Drawer around the
        // picker would take the same Escape and could discard an unsaved draft.
        if (this.open() || this.editing() !== null) {
          event.preventDefault();
        }
        if (this.editing() !== null) {
          this.stopEditing();
        }
        this.close();
        if (!this.multiple()) {
          this.text.set(this.selected()[0]?.label ?? '');
          this.typed.set(false);
        }
        break;
      default:
        break;
    }
  }

  /** Leaving the picker altogether leaves the typed-IRI chip being edited as it was. */
  protected onFocusout(event: FocusEvent): void {
    const next = event.relatedTarget;
    if (
      this.editing() !== null &&
      !(next instanceof Node && this.host.nativeElement.contains(next))
    ) {
      this.stopEditing();
    }
  }

  /** A click on the input opens the listbox, like a select, also when it has the focus already. */
  protected show(): void {
    if (!this.open()) {
      this.above.set(this.fitsBetterAbove());
    }
    this.expanded.set(true);
  }

  protected pick(option: PickerOption): void {
    this.typed.set(false);
    this.close();
    if (!this.multiple()) {
      this.text.set(option.label);
      this.commit([option]);
      return;
    }
    const editing = this.editing();
    const kept = this.selected().filter((chosen) => chosen.key !== editing);
    this.editing.set(null);
    this.text.set('');
    if (!kept.some((chosen) => chosen.key === option.key)) {
      this.commit([...kept, option]);
    } else if (kept.length !== this.selected().length) {
      this.commit(kept);
    }
  }

  protected remove(option: PickerOption): void {
    if (this.editing() === option.key) {
      this.stopEditing();
    }
    this.commit(this.selected().filter((chosen) => chosen.key !== option.key));
    this.input()?.nativeElement.focus();
  }

  /** A checkbox of a multi-value `list` changed. */
  protected onCheck(option: PickerOption, event: Event): void {
    if ((event.target as HTMLInputElement).checked) {
      this.commit([...this.selected().filter((chosen) => chosen.key !== option.key), option]);
    } else {
      this.commit(this.selected().filter((chosen) => chosen.key !== option.key));
    }
  }

  protected clear(): void {
    this.commit([]);
  }

  /** A typed IRI's chip: put its IRI back in the input; a second click cancels. */
  protected editChip(option: PickerOption): void {
    if (this.editing() === option.key) {
      this.stopEditing();
      return;
    }
    this.editing.set(option.key);
    this.text.set(option.key);
    this.typed.set(false);
    this.close();
    this.input()?.nativeElement.focus();
  }

  /** A row of the tree was chosen or unchosen; a one-value field takes it and closes the tree. */
  protected onTreePick(option: PickerOption): void {
    if (!this.multiple()) {
      this.pick(option);
      this.browsing.set(false);
      return;
    }
    if (this.selected().some((chosen) => chosen.key === option.key)) {
      this.commit(this.selected().filter((chosen) => chosen.key !== option.key));
    } else {
      this.commit([...this.selected(), option]);
    }
  }

  private stopEditing(): void {
    this.editing.set(null);
    this.text.set('');
    this.close();
  }

  private close(): void {
    this.expanded.set(false);
  }

  private commit(next: readonly PickerOption[]): void {
    this.selected.set(next);
    this.valueChange.emit(next.map((option) => option.key));
  }

  private moveActive(step: number): void {
    const count = this.visible().length;
    if (count === 0) {
      return;
    }
    const current = this.activeIndex();
    const next = current === -1 ? (step > 0 ? 0 : count - 1) : (current + step + count) % count;
    this.activeIndex.set(next);
    const id = this.optionId(next);
    this.host.nativeElement.querySelector(`[id="${id}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }

  /**
   * A listbox that would not fit below the input, with more room above it (a picker at the bottom
   * of the page), opens upward. Decided when it opens, not while the user filters, so it does not
   * jump as the list shrinks.
   */
  private fitsBetterAbove(): boolean {
    const element = this.input()?.nativeElement;
    if (!element) {
      return false;
    }
    const { top, bottom } = element.getBoundingClientRect();
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const below = window.innerHeight - bottom;
    return below < LISTBOX_MAX_REM * rem && top > below;
  }
}
