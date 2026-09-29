import { Component, computed, inject, input, output } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import type { FilterField, FilterRow as FilterRowModel } from '@health-ri/search-builder';
import { FilterOperator, OPERATOR_LABELS, OPERATORS_BY_WIDGET } from '@health-ri/search-builder';
import { deriveWidget, type WidgetKind } from '@health-ri/shacl-form';
import { Button, Dropdown, Select, TextField } from '@health-ri/ui';
import { Subject, debounceTime, distinctUntilChanged, of, switchMap } from 'rxjs';
import { SearchBuilderService } from '../search-builder.service';

const SUGGESTION_DEBOUNCE_MS = 300;
const SUGGESTIBLE_WIDGETS: ReadonlySet<WidgetKind> = new Set(['text', 'textarea', 'uri']);

/**
 * One field/operator/value row, presentational: all state lives in `SearchBuilderService`
 * (injected directly, not threaded through further `@Input`s — see that service's doc comment),
 * this component only renders the current `row()` and emits the patches a user's interaction
 * implies via `changed`/`removed`. Value-suggestion *fetching* is this component's job (deciding
 * when/what to ask `SearchBuilderService.suggestValues` for, and debouncing it) — rendering the
 * suggestion list itself is `@health-ri/ui`'s `Dropdown` component's job, a generic, reusable
 * piece shared with anything else that needs an explicitly-styled autocomplete popup.
 */
@Component({
  selector: 'fdp-filter-row',
  imports: [Button, Select, TextField, Dropdown],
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

  protected readonly enumOptions = computed(
    () => this.selectedField()?.representativeShape.in ?? [],
  );
  protected readonly isBetween = computed(() => this.row().operator === FilterOperator.Between);

  protected readonly suggestionsEligible = computed(() => this.isSuggestible(this.widget()));

  private readonly suggestionRequests = new Subject<string>();
  protected readonly suggestions = toSignal(
    this.suggestionRequests.pipe(
      debounceTime(SUGGESTION_DEBOUNCE_MS),
      distinctUntilChanged(),
      switchMap((prefix) => {
        const field = this.selectedField();
        return field === null
          ? of([])
          : this.searchBuilderService.suggestValues(field.path, prefix);
      }),
    ),
    { initialValue: [] as string[] },
  );

  protected onFieldChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    const fieldPath = value === '' ? null : value;
    this.changed.emit({ fieldPath, operator: null, value: '', valueTo: '' });

    // Seeds the suggestion list with an unfiltered fetch right away, rather than only once the
    // user starts typing - the value input is empty at this point (reset above), so this asks
    // for the same "no prefix" suggestions typing a first keystroke would.
    const field =
      fieldPath === null
        ? null
        : (this.fields().find((candidate) => candidate.path === fieldPath) ?? null);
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
  }

  /** `Dropdown`'s own `(valueChange)` — a plain string, not an `Event`, since it owns its input directly. */
  protected onValueChange(value: string): void {
    this.changed.emit({ value });
    if (this.suggestionsEligible()) {
      this.suggestionRequests.next(value);
    }
  }

  protected onValueToInput(event: Event): void {
    this.changed.emit({ valueTo: (event.target as HTMLInputElement).value });
  }

  protected remove(): void {
    this.removed.emit();
  }

  private isSuggestible(widget: WidgetKind | null): boolean {
    return widget !== null && SUGGESTIBLE_WIDGETS.has(widget);
  }
}
