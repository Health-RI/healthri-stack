import { Component, input, output, signal } from '@angular/core';

export type DropdownInputType = 'text' | 'url';

/**
 * A text/url input with an explicitly-styled suggestion list — the reusable version of the
 * combobox `apps/fair-data-point-client`'s `filter-row` first built for its value-suggestion
 * autocomplete. Deliberately not a native `<datalist>`: no browser lets page CSS control a
 * datalist popup's own colors at all, which is what originally produced white-on-white text once
 * the OS preferred dark mode.
 *
 * Purely presentational — it renders whatever `suggestions()` it's given and emits `valueChange`
 * on typing or picking one; it has no idea where suggestions come from (fetching, debouncing, and
 * deciding *when* to ask are the consumer's job, since those are app-specific business/UI-timing
 * concerns, not a generic dropdown's).
 */
@Component({
  selector: 'ui-dropdown',
  templateUrl: './dropdown.html',
  styleUrl: './dropdown.scss',
})
export class Dropdown {
  readonly value = input.required<string>();
  readonly suggestions = input<readonly string[]>([]);
  readonly type = input<DropdownInputType>('text');
  readonly ariaLabel = input<string | null>(null);

  readonly valueChange = output<string>();

  protected readonly listboxId = `ui-dropdown-${crypto.randomUUID()}`;
  protected readonly open = signal(false);
  protected readonly highlightedIndex = signal(-1);

  protected onInput(event: Event): void {
    this.valueChange.emit((event.target as HTMLInputElement).value);
    this.open.set(true);
    this.highlightedIndex.set(-1);
  }

  protected onFocus(): void {
    this.open.set(true);
  }

  /** Delayed so a `(mousedown)`-selected suggestion's `(click)` still fires before this closes the list. */
  protected onBlur(): void {
    setTimeout(() => this.open.set(false), 150);
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (!this.open()) {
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
          this.select(highlighted);
        }
        break;
      }
      case 'Escape':
        this.open.set(false);
        break;
      default:
        break;
    }
  }

  protected select(value: string): void {
    this.valueChange.emit(value);
    this.open.set(false);
    this.highlightedIndex.set(-1);
  }
}
