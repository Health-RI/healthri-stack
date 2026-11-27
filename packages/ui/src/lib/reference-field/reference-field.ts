import {
  Component,
  type ElementRef,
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
import { TextField } from '../text-field/text-field';

/** A record the field links to, or one it could link to. */
export interface ReferenceFieldRecord {
  readonly id: string;
  /** What the record is called, e.g. "Radboud university medical center". */
  readonly name: string;
  /** A short line under the name that tells two records apart, e.g. "ROR 05wg1m734". */
  readonly summary?: string;
}

/** The words of the field's buttons and chooser; the app's to word, naming the target type. */
export interface ReferenceFieldLabels {
  /** The button that opens the chooser, e.g. "Choose publisher". */
  readonly choose: string;
  /** The same button when a single-valued field already links a record, e.g. "Change publisher". */
  readonly change: string;
  /** The accessible name of the icon button beside it that creates a record, e.g. "Create new publisher". */
  readonly create: string;
  /** The named button that creates a record when there is none to choose, e.g. "Add publisher". */
  readonly add: string;
  /** The accessible name of the chooser's search box, e.g. "Search publishers". */
  readonly search: string;
  /** Its placeholder, e.g. "Search…". */
  readonly searchPlaceholder: string;
  /** The accessible name of the list of matches, e.g. "Publishers". */
  readonly results: string;
  /** Shown when the search matches nothing, e.g. "No matches." */
  readonly noMatches: string;
  /** Said before a record's name on the button that opens it, e.g. "Open" gives "Open Radboudumc". */
  readonly open: string;
  /** Said before a record's name on its remove button, e.g. "Remove". */
  readonly remove: string;
}

/**
 * A field whose value is another record (a publisher, a contact point, a distribution), as the
 * parent form shows it; ported from fairdata-form's choose-or-create reference widget
 * (`reference.html`, `_reference_values.html`, `reference_chooser_results.html`).
 *
 * Purely presentational: the consumer gives the linked records (`values`) and the matches for the
 * current search (`choices`), and gets the user's intent back:
 *
 * - `edit` (a record's id): open it, usually in a `ui-drawer`.
 * - `remove` (id): unlink it.
 * - `choose` (id): link an existing record; `searchChange` (the query, `''` when the chooser opens)
 *   asks for the matching ones.
 * - `create`: make a new record, usually in a drawer, linked once it is saved.
 *
 * A single-valued field holding a record offers only "Change", which replaces it; "create" comes
 * back once the record is removed. When there is nothing to choose (`canChoose` false) the create
 * button is the named, primary one. The chooser follows the WAI-ARIA combobox pattern: the search
 * box keeps focus, the arrow keys move through the matches, Enter links one, Escape closes it.
 */
@Component({
  selector: 'ui-reference-field',
  imports: [Button, TextField],
  templateUrl: './reference-field.html',
  styleUrl: './reference-field.scss',
})
export class ReferenceField {
  readonly label = input.required<string>();
  readonly labels = input.required<ReferenceFieldLabels>();
  readonly hint = input<string | null>(null);
  readonly error = input<string | null>(null);
  readonly required = input(false);
  readonly disabled = input(false);
  /** Whether the field may link more than one record. */
  readonly multiple = input(false);
  readonly values = input<readonly ReferenceFieldRecord[]>([]);
  /** The records matching the chooser's current search. */
  readonly choices = input<readonly ReferenceFieldRecord[]>([]);
  /** Whether there are existing records to choose from at all. */
  readonly canChoose = input(true);
  /** Whether the user may create a new record here. */
  readonly canCreate = input(true);

  readonly edit = output<string>();
  readonly remove = output<string>();
  readonly choose = output<string>();
  readonly create = output();
  readonly searchChange = output<string>();

  private readonly injector = inject(Injector);
  private readonly idPrefix = `ui-reference-field-${crypto.randomUUID()}`;
  protected readonly hintId = `${this.idPrefix}-hint`;
  protected readonly errorId = `${this.idPrefix}-error`;
  protected readonly panelId = `${this.idPrefix}-chooser`;
  protected readonly listId = `${this.idPrefix}-matches`;

  protected readonly chooserOpen = signal(false);
  protected readonly query = signal('');
  protected readonly highlighted = signal(-1);

  private readonly toggleButton = viewChild<ElementRef<HTMLButtonElement>>('toggleButton');
  private readonly searchBox = viewChild<ElementRef<HTMLInputElement>>('searchBox');

  /** A single-valued field that already links a record: choosing replaces it. */
  protected readonly replacing = computed(() => !this.multiple() && this.values().length > 0);

  protected readonly describedBy = computed(() => {
    const ids = [this.hint() ? this.hintId : null, this.error() ? this.errorId : null].filter(
      (id) => id !== null,
    );
    return ids.length > 0 ? ids.join(' ') : null;
  });

  protected readonly activeOptionId = computed(() => {
    const index = this.highlighted();
    return index >= 0 && index < this.choices().length ? this.optionId(index) : null;
  });

  protected optionId(index: number): string {
    return `${this.idPrefix}-match-${index}`;
  }

  protected toggleChooser(): void {
    if (this.chooserOpen()) {
      this.closeChooser(false);
      return;
    }
    this.chooserOpen.set(true);
    this.query.set('');
    this.highlighted.set(-1);
    this.searchChange.emit('');
    afterNextRender(() => this.searchBox()?.nativeElement.focus(), { injector: this.injector });
  }

  protected closeChooser(refocus: boolean): void {
    this.chooserOpen.set(false);
    this.highlighted.set(-1);
    if (refocus) {
      this.toggleButton()?.nativeElement.focus();
    }
  }

  /** Focus that leaves the chooser (a click elsewhere, Tab onwards) closes it. */
  protected onChooserFocusOut(event: FocusEvent): void {
    const chooser = event.currentTarget as HTMLElement;
    const next = event.relatedTarget as Node | null;
    if (this.chooserOpen() && (next === null || !chooser.contains(next))) {
      this.closeChooser(false);
    }
  }

  protected onSearch(event: Event): void {
    const query = (event.target as HTMLInputElement).value;
    this.query.set(query);
    this.highlighted.set(-1);
    this.searchChange.emit(query);
  }

  protected onSearchKeydown(event: KeyboardEvent): void {
    const count = this.choices().length;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        this.highlighted.update((index) => (count === 0 ? -1 : Math.min(index + 1, count - 1)));
        this.scrollHighlightedIntoView();
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.highlighted.update((index) => Math.max(index - 1, -1));
        this.scrollHighlightedIntoView();
        break;
      case 'Enter': {
        // Always consumed: the search box is a form control, and Enter with nothing highlighted
        // would otherwise submit the form around this field.
        event.preventDefault();
        const choice = this.choices()[this.highlighted()];
        if (choice !== undefined) {
          this.pick(choice.id);
        }
        break;
      }
      case 'Escape':
        event.preventDefault();
        this.closeChooser(true);
        break;
      default:
        break;
    }
  }

  /** The list scrolls (`max-block-size`), so the option the arrow keys reach must be brought in view. */
  private scrollHighlightedIntoView(): void {
    afterNextRender(
      () => {
        const index = this.highlighted();
        const box = this.searchBox()?.nativeElement;
        if (index >= 0 && box !== undefined) {
          const root = box.getRootNode() as Document | ShadowRoot;
          root.getElementById(this.optionId(index))?.scrollIntoView({ block: 'nearest' });
        }
      },
      { injector: this.injector },
    );
  }

  protected pick(id: string): void {
    this.choose.emit(id);
    this.closeChooser(true);
  }
}
