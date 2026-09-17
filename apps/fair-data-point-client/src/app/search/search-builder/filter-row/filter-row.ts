import { Component, computed, inject, input, output, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import type { FilterField, FilterRow as FilterRowModel } from '@health-ri/search-builder';
import { FilterOperator, OPERATOR_LABELS, OPERATORS_BY_WIDGET } from '@health-ri/search-builder';
import { deriveWidget, type WidgetKind } from '@health-ri/shacl-form';
import { Subject, debounceTime, distinctUntilChanged, of, switchMap } from 'rxjs';
import { SearchBuilderService } from '../search-builder.service';

const SUGGESTION_DEBOUNCE_MS = 300;
const SUGGESTIBLE_WIDGETS: ReadonlySet<WidgetKind> = new Set(['text', 'textarea', 'uri']);

/**
 * One field/operator/value row, presentational: all state lives in `SearchBuilderService`
 * (injected directly, not threaded through further `@Input`s — see that service's doc comment),
 * this component only renders the current `row()` and emits the patches a user's interaction
 * implies via `changed`/`removed`. Value-suggestion *fetching* is the service's job
 * (`suggestValues`); this component only owns the debounce timing of *when* to ask, which is a
 * UI-interaction concern rather than business logic.
 */
@Component({
  selector: 'fdp-filter-row',
  templateUrl: './filter-row.html',
  styleUrl: './filter-row.scss',
})
export class FilterRow {
  readonly row = input.required<FilterRowModel>();
  readonly fields = input.required<FilterField[]>();

  readonly changed = output<Partial<FilterRowModel>>();
  readonly removed = output();

  private readonly searchBuilderService = inject(SearchBuilderService);

  protected readonly FilterOperator = FilterOperator;
  protected readonly operatorLabels = OPERATOR_LABELS;

  protected readonly selectedField = computed<FilterField | null>(
    () => this.fields().find((field) => field.path === this.row().fieldPath) ?? null,
  );

  protected readonly widget = computed<WidgetKind | null>(() => {
    const field = this.selectedField();
    return field === null ? null : deriveWidget(field.representativeShape);
  });

  protected readonly operatorOptions = computed<readonly FilterOperator[]>(() => {
    const widget = this.widget();
    // eslint-disable-next-line security/detect-object-injection -- `widget` is `deriveWidget`'s own closed WidgetKind union, never user input.
    return widget === null ? [] : OPERATORS_BY_WIDGET[widget];
  });

  protected readonly enumOptions = computed(() => this.selectedField()?.representativeShape.in ?? []);
  protected readonly isBetween = computed(() => this.row().operator === FilterOperator.Between);

  protected readonly suggestionsEligible = computed(() => this.isSuggestible(this.widget()));

  // A custom, explicitly-styled listbox rather than a native `<datalist>` — no browser lets page
  // CSS reliably control a datalist popup's colors (it always falls back to OS-native rendering),
  // which is exactly what produced white-on-white text once a suggestion was picked.
  protected readonly suggestionsOpen = signal(false);
  protected readonly highlightedIndex = signal(-1);

  private readonly suggestionRequests = new Subject<string>();
  protected readonly suggestions = toSignal(
    this.suggestionRequests.pipe(
      debounceTime(SUGGESTION_DEBOUNCE_MS),
      distinctUntilChanged(),
      switchMap((prefix) => {
        const field = this.selectedField();
        return field === null ? of([]) : this.searchBuilderService.suggestValues(field.path, prefix);
      }),
    ),
    { initialValue: [] as string[] },
  );

  protected onFieldChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    const fieldPath = value === '' ? null : value;
    this.changed.emit({ fieldPath, operator: null, value: '', valueTo: '' });

    // Seeds the datalist with an unfiltered suggestion list right away, rather than only once the
    // user starts typing - the value input is empty at this point (reset above), so this asks
    // for the same "no prefix" suggestions `onValueInput` would ask for on a first keystroke.
    const field = fieldPath === null ? null : (this.fields().find((candidate) => candidate.path === fieldPath) ?? null);
    if (field !== null && this.isSuggestible(deriveWidget(field.representativeShape))) {
      this.suggestionRequests.next('');
    }
  }

  protected onOperatorChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.changed.emit({ operator: value === '' ? null : (value as FilterOperator) });
  }

  protected onValueInput(event: Event): void {
    const value = (event.target as HTMLInputElement | HTMLSelectElement).value;
    this.changed.emit({ value });
    if (this.suggestionsEligible()) {
      this.suggestionRequests.next(value);
      this.suggestionsOpen.set(true);
      this.highlightedIndex.set(-1);
    }
  }

  protected onValueToInput(event: Event): void {
    this.changed.emit({ valueTo: (event.target as HTMLInputElement).value });
  }

  protected onValueFocus(): void {
    if (this.suggestionsEligible()) {
      this.suggestionsOpen.set(true);
    }
  }

  /** Delayed so a `(mousedown)`-selected suggestion's `(click)` still fires before this closes the list. */
  protected onValueBlur(): void {
    setTimeout(() => this.suggestionsOpen.set(false), 150);
  }

  protected onValueKeydown(event: KeyboardEvent): void {
    if (!this.suggestionsOpen()) {
      return;
    }
    const suggestions = this.suggestions();
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        this.highlightedIndex.update((index) => Math.min(index + 1, suggestions.length - 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.highlightedIndex.update((index) => Math.max(index - 1, -1));
        break;
      case 'Enter': {
        const highlighted = suggestions[this.highlightedIndex()];
        if (highlighted !== undefined) {
          event.preventDefault();
          this.selectSuggestion(highlighted);
        }
        break;
      }
      case 'Escape':
        this.suggestionsOpen.set(false);
        break;
      default:
        break;
    }
  }

  protected selectSuggestion(value: string): void {
    this.changed.emit({ value });
    this.suggestionsOpen.set(false);
    this.highlightedIndex.set(-1);
  }

  protected remove(): void {
    this.removed.emit();
  }

  private isSuggestible(widget: WidgetKind | null): boolean {
    return widget !== null && SUGGESTIBLE_WIDGETS.has(widget);
  }
}
