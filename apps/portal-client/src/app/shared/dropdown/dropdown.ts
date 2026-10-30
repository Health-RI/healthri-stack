import { Component, ElementRef, inject, input, signal } from '@angular/core';

/** A button that discloses a panel, closing on Escape, an outside click, or the panel being
 * clicked (a link inside it was followed). The button's face and the panel are projected. */
@Component({
  selector: 'pt-dropdown',
  templateUrl: './dropdown.html',
  styleUrl: './dropdown.scss',
  host: {
    '(document:click)': 'closeOnOutsideClick($event)',
    '(keydown.escape)': 'open.set(false)',
  },
})
export class Dropdown {
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);

  /** The accessible name of the button, for a face that is only an icon or abbreviation. */
  readonly label = input<string>();
  /** Which edge of the button the panel lines up with. */
  readonly align = input<'start' | 'end'>('start');
  protected readonly open = signal(false);

  protected toggle(): void {
    this.open.update((open) => !open);
  }

  protected closeOnOutsideClick(event: Event): void {
    if (event.target instanceof Node && !this.host.nativeElement.contains(event.target)) {
      this.open.set(false);
    }
  }
}
