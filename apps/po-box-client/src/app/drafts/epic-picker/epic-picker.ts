import { Component, computed, inject, input, output, signal } from '@angular/core';
import { rxResource, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { TextField } from '@health-ri/ui';
import { debounceTime } from 'rxjs';
import { BoardsPipe } from '../../core/boards.pipe';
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
  imports: [BoardsPipe, TextField],
  templateUrl: './epic-picker.html',
  styleUrl: './epic-picker.scss',
})
export class EpicPicker {
  private readonly epicService = inject(EpicService);

  readonly productId = input.required<string>();

  /**
   * Whether the product's tickets can go to more than one board. Then each epic says which, because
   * the epic chosen decides the board the ticket is created on; with one board it would only repeat
   * what the page already says. It comes from the product, not from the epics on screen: a page or
   * a search can hold the epics of one board only while others exist.
   */
  readonly namesBoards = input.required<boolean>();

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

  /**
   * Whether the matches on screen are not yet the answer to what is typed: the text is still
   * settling, or the server has not answered. While they are, "No open epics match." would be a
   * claim about earlier text, so the picker says it is searching instead.
   */
  protected readonly searching = computed(
    () => this.searchText() !== this.settledText() || this.matches.isLoading(),
  );

  protected onSearchInput(event: Event): void {
    this.searchText.set((event.target as HTMLInputElement).value);
  }

  /** Enter in the search box chooses the epic when exactly one matches what is typed. */
  protected onSearchEnter(event: Event): void {
    event.preventDefault();
    if (this.searching() || !this.matches.hasValue()) {
      return;
    }
    const { items, total } = this.matches.value();
    if (total === 1 && items.length === 1) {
      this.chosen.emit(items[0]);
    }
  }
}
