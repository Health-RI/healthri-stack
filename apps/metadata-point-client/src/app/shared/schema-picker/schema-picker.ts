import {
  Component,
  booleanAttribute,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { rxResource, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { TextField } from '@health-ri/ui';
import { debounceTime, of } from 'rxjs';
import type { MetadataSchemaSummary } from '../../schemas/schema.model';
import { SchemaService } from '../../schemas/schema.service';

let nextId = 0;

/** How long to wait after the last keystroke before asking the server. */
const SEARCH_DEBOUNCE_MS = 250;

/** How many matches are offered at once; typing narrows them. */
const MATCHES_SHOWN = 10;

/**
 * A choice of schemas that never loads them all: the person types, the server finds the matches
 * (`GET /metadata-schemas?q=`, one short page), and the chosen ones are named by their ids alone.
 * There can be hundreds of schemas, so a list of every one is neither fast nor usable.
 *
 * With `multiple` any number can be chosen and each match toggles; otherwise choosing one replaces
 * the last, and `noneLabel` (when given) adds a way to choose none. `disabledIds` are shown but
 * cannot be chosen, for the ones that are already taken. Purely a control: it emits the chosen ids
 * and the consumer keeps them.
 */
@Component({
  selector: 'mdp-schema-picker',
  imports: [TextField],
  templateUrl: './schema-picker.html',
  styleUrl: './schema-picker.scss',
})
export class SchemaPicker {
  private readonly schemaService = inject(SchemaService);

  /** What the control is called, e.g. "Schema(s)". */
  readonly label = input.required<string>();
  readonly multiple = input(false, { transform: booleanAttribute });
  readonly selectedIds = input<readonly string[]>([]);
  readonly disabledIds = input<readonly string[]>([]);
  readonly disabled = input(false, { transform: booleanAttribute });
  /** For a single choice: the name of the "none of them" option, or `null` for no such option. */
  readonly noneLabel = input<string | null>(null);

  readonly selectedIdsChange = output<string[]>();

  protected readonly searchId = `mdp-schema-picker-${String(nextId++)}`;
  protected readonly searchText = signal('');

  private readonly settledText = toSignal(
    toObservable(this.searchText).pipe(debounceTime(SEARCH_DEBOUNCE_MS)),
    { initialValue: '' },
  );

  protected readonly matches = rxResource({
    params: () => ({ text: this.settledText() }),
    stream: ({ params }) => this.schemaService.list({ text: params.text, pageSize: MATCHES_SHOWN }),
  });

  /** The chosen schemas, named. Found by id, so a choice outside the current matches is named too. */
  private readonly chosenSchemas = rxResource({
    params: () => {
      const ids = this.selectedIds();
      return ids.length === 0 ? null : { ids };
    },
    stream: ({ params }) => (params === null ? of([]) : this.schemaService.find(params.ids)),
  });

  /** Whether the chosen schemas are still being named, so a name that is missing can be told from one still to come. */
  protected readonly naming = computed(() => this.chosenSchemas.isLoading());

  protected readonly chosen = computed(() => {
    const byId = new Map(
      (this.chosenSchemas.hasValue() ? this.chosenSchemas.value() : []).map((schema) => [
        schema.id,
        schema,
      ]),
    );
    return this.selectedIds().map((id) => ({ id, schema: byId.get(id) }));
  });

  protected nameOf(schema: MetadataSchemaSummary): string {
    return `${schema.label} v${schema.version}`;
  }

  protected isChosen(id: string): boolean {
    return this.selectedIds().includes(id);
  }

  protected isTaken(id: string): boolean {
    return this.disabledIds().includes(id);
  }

  protected onSearchInput(event: Event): void {
    this.searchText.set((event.target as HTMLInputElement).value);
  }

  protected choose(id: string): void {
    if (!this.multiple()) {
      this.selectedIdsChange.emit([id]);
    } else if (this.isChosen(id)) {
      this.remove(id);
    } else {
      this.selectedIdsChange.emit([...this.selectedIds(), id]);
    }
  }

  protected remove(id: string): void {
    this.selectedIdsChange.emit(this.selectedIds().filter((chosen) => chosen !== id));
  }

  protected clear(): void {
    this.selectedIdsChange.emit([]);
  }
}
