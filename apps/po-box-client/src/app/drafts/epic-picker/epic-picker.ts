import { Component, inject, input, output, signal } from '@angular/core';
import { rxResource, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { TextField } from '@health-ri/ui';
import { debounceTime } from 'rxjs';
import type { EpicView } from '../../core/chat.model';
import { EpicService } from '../../core/epic.service';

let nextId = 0;

/** How long to wait after the last keystroke before asking the server. */
const SEARCH_DEBOUNCE_MS = 250;

/** How many matches are offered at once; typing narrows them. */
const MATCHES_SHOWN = 10;

/**
 * A choice of epic that never loads them all: the person types, the server finds the matches
 * (`GET /products/{id}/epics?q=`, one short page) and says how many there are in total. Purely a
 * control: it emits the epic chosen and the consumer keeps it.
 */
@Component({
  selector: 'pob-epic-picker',
  imports: [TextField],
  templateUrl: './epic-picker.html',
  styleUrl: './epic-picker.scss',
})
export class EpicPicker {
  private readonly epicService = inject(EpicService);

  readonly productId = input.required<string>();

  readonly chosen = output<EpicView>();

  protected readonly searchId = `pob-epic-picker-${String(nextId++)}`;
  protected readonly searchText = signal('');

  private readonly settledText = toSignal(
    toObservable(this.searchText).pipe(debounceTime(SEARCH_DEBOUNCE_MS)),
    { initialValue: '' },
  );

  protected readonly matches = rxResource({
    params: () => ({ productId: this.productId(), text: this.settledText() }),
    stream: ({ params }) =>
      this.epicService.list(params.productId, { text: params.text, pageSize: MATCHES_SHOWN }),
  });

  protected onSearchInput(event: Event): void {
    this.searchText.set((event.target as HTMLInputElement).value);
  }
}
