import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Button } from '../button/button';
import { FieldShell } from '../field-shell/field-shell';
import { TextField } from '../text-field/text-field';

/** One dataset description in the catalog. */
export interface CatalogDatasetRow {
  readonly id: string;
  readonly name: string;
  /** Where the description opens; `null` when there is nowhere to open it. */
  readonly href: string | null;
  /** The dataset is published in the Metadata Point and keeps its catalog: no remove. */
  readonly locked: boolean;
}

/** A description that can be taken into the catalog. */
export interface CatalogDatasetChoice {
  readonly id: string;
  readonly name: string;
}

/** The words of the field; the app's to word. Row-specific ones take the dataset's name. */
export interface CatalogDatasetsLabels {
  /** Shown instead of the list before the catalog exists, e.g. "The datasets in this catalog". */
  readonly placeholder: string;
  /** The open link's name, e.g. `(name) => \`Open ${name}\``. */
  readonly open: (name: string) => string;
  /** The remove button's name, e.g. `(name) => \`Remove ${name}\``. */
  readonly remove: (name: string) => string;
  /** The badge of a row that can't be removed, e.g. "In the Metadata Point". */
  readonly locked: string;
  /** The button that opens the chooser, e.g. "Choose dataset". */
  readonly choose: string;
  /** The chooser's search field name, e.g. "Search datasets". */
  readonly search: string;
  /** Its placeholder, e.g. "Search…". */
  readonly searchPlaceholder: string;
  /** Said when the search finds nothing, e.g. "No matches." */
  readonly noMatches: string;
}

/**
 * A catalog's datasets field: the dataset descriptions in this catalog, one row each with a link
 * to open it and a remove button, and a chooser that takes another description in; ported from
 * fairdata-form's `widgets/catalog_datasets.html` (and the chooser results it loads).
 *
 * Purely presentational: the rows (`rows`) and the chooser's results (`choices`) come in, and the
 * user's intent goes out: `remove` a row, `choose` a description, `searchChange` with what to look
 * for (`''` when the chooser opens, so the consumer can show the first results). Fetching, linking
 * and unlinking, and debouncing the search are the consumer's. A row that is `locked` (its dataset
 * is published in the Metadata Point and keeps its catalog) shows a badge instead of a remove button.
 *
 * The original's typed IRIs of datasets elsewhere are a URL list entry (`_url_entry.html` with
 * `tag-input.js`), the same control as a reference's typed IRIs; that entry goes in the
 * `[uiCatalogDatasetsEntry]` slot above the list, as in the original.
 *
 * The chooser is a disclosure (a button with `aria-expanded` and the panel it controls) holding a
 * labelled search field and the results as buttons: Arrow Down moves from the search into the
 * results, Arrow Up and Down between them, Escape closes and returns to the button, and a click
 * outside closes it. Inside a `FieldShell` (with `group` set) the field is named by its label.
 */
@Component({
  selector: 'ui-catalog-datasets',
  imports: [Button, TextField],
  templateUrl: './catalog-datasets.html',
  styleUrl: './catalog-datasets.scss',
  host: {
    role: 'group',
    '[attr.aria-labelledby]': 'labelledBy()',
    '(document:click)': 'onDocumentClick($event)',
  },
})
export class CatalogDatasets {
  readonly rows = input<readonly CatalogDatasetRow[]>([]);
  /** The chooser's results for the current search. */
  readonly choices = input<readonly CatalogDatasetChoice[]>([]);
  /** Whether there is anything left to choose: without it, no chooser. */
  readonly canChoose = input(true);
  /** The catalog doesn't exist yet (an unsaved form, a preview): a placeholder instead. */
  readonly placeholder = input(false);
  readonly disabled = input(false);
  readonly labels = input.required<CatalogDatasetsLabels>();
  /** The id of the element naming the field, when it is not inside a `FieldShell`. */
  readonly ariaLabelledBy = input<string | null>(null);

  readonly remove = output<CatalogDatasetRow>();
  readonly choose = output<CatalogDatasetChoice>();
  readonly searchChange = output<string>();

  private readonly field = inject(FieldShell, { optional: true });
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly idPrefix = `ui-catalog-datasets-${crypto.randomUUID()}`;
  protected readonly panelId = `${this.idPrefix}-chooser`;
  protected readonly searchId = `${this.idPrefix}-search`;

  private readonly toggle = viewChild<ElementRef<HTMLButtonElement>>('toggle');
  private readonly search = viewChild<ElementRef<HTMLInputElement>>('search');
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');

  protected readonly open = signal(false);
  protected readonly query = signal('');

  protected readonly labelledBy = computed(
    () => this.ariaLabelledBy() ?? this.field?.labelId ?? null,
  );

  protected toggleChooser(): void {
    if (this.open()) {
      this.close(false);
      return;
    }
    this.open.set(true);
    this.query.set('');
    this.searchChange.emit('');
    afterNextRender(() => this.search()?.nativeElement.focus(), { injector: this.injector });
  }

  protected onSearch(event: Event): void {
    const query = (event.target as HTMLInputElement).value;
    this.query.set(query);
    this.searchChange.emit(query);
  }

  protected pick(choice: CatalogDatasetChoice): void {
    this.choose.emit(choice);
    this.close(true);
  }

  /** Arrow keys between the search and the results; Escape closes, back on the button. */
  protected onPanelKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.close(true);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
      return;
    }
    const panel = this.panel()?.nativeElement;
    if (!panel) {
      return;
    }
    const stops = [
      this.search()?.nativeElement,
      ...Array.from(panel.querySelectorAll<HTMLButtonElement>('.catalog-datasets__result')),
    ].filter((stop) => stop !== undefined);
    const index = stops.indexOf(document.activeElement as HTMLInputElement | HTMLButtonElement);
    const next = event.key === 'ArrowDown' ? index + 1 : index - 1;
    const target = stops.at(Math.min(Math.max(next, 0), stops.length - 1));
    if (target) {
      event.preventDefault();
      target.focus();
    }
  }

  protected onDocumentClick(event: MouseEvent): void {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node)) {
      this.close(false);
    }
  }

  private close(refocus: boolean): void {
    this.open.set(false);
    if (refocus) {
      this.toggle()?.nativeElement.focus();
    }
  }
}
