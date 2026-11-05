import { Component, computed, input, output } from '@angular/core';

/** How to name what was found, for one and for several. */
export interface CountNoun {
  one: string;
  other: string;
}

/**
 * The line above a faceted search's results, after the reference catalogue's: how many were
 * found, and a way to clear every filter when there is one to clear.
 */
@Component({
  selector: 'sb-search-summary',
  templateUrl: './search-summary.html',
  styleUrl: './search-summary.scss',
})
export class SearchSummary {
  readonly count = input.required<number>();
  readonly noun = input.required<CountNoun>();
  readonly canClear = input.required<boolean>();

  readonly cleared = output();

  protected readonly label = computed(() => {
    const count = this.count();
    return `${count} ${count === 1 ? this.noun().one : this.noun().other}`;
  });
}
