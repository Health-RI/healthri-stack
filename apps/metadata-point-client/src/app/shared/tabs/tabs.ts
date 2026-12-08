import { Component, input, output } from '@angular/core';

export interface Tab {
  readonly id: string;
  readonly label: string;
}

/**
 * The strip of tabs above a panel. It owns only the choosing: the parent shows whichever panel
 * matches `active` and gives it `role="tabpanel"` with `aria-labelledby="<tabs id>-<tab id>"`.
 * Arrow keys, Home and End move between tabs as the ARIA tab pattern asks.
 */
@Component({
  selector: 'mdp-tabs',
  templateUrl: './tabs.html',
  styleUrl: './tabs.scss',
})
export class Tabs {
  readonly tabs = input.required<readonly Tab[]>();
  readonly active = input.required<string>();
  /** Prefix for each tab's element id, so a panel can name the tab that labels it. */
  readonly idPrefix = input.required<string>();
  readonly activeChange = output<string>();

  protected onKeydown(event: KeyboardEvent): void {
    const tabs = this.tabs();
    const index = tabs.findIndex((tab) => tab.id === this.active());
    const next = this.nextIndex(event.key, index, tabs.length);
    if (next === null) {
      return;
    }
    event.preventDefault();
    const target = tabs.at(next);
    if (target !== undefined) {
      this.activeChange.emit(target.id);
      (event.currentTarget as HTMLElement).parentElement
        ?.querySelector<HTMLElement>(`#${this.idPrefix()}-${target.id}`)
        ?.focus();
    }
  }

  private nextIndex(key: string, index: number, count: number): number | null {
    switch (key) {
      case 'ArrowRight':
        return (index + 1) % count;
      case 'ArrowLeft':
        return (index - 1 + count) % count;
      case 'Home':
        return 0;
      case 'End':
        return count - 1;
      default:
        return null;
    }
  }
}
