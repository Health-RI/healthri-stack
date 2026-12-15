import { Component, ElementRef, inject, input, signal } from '@angular/core';
import type { DifficultyLevel } from '../../core/chat.model';
import { DifficultyMatrixService } from '../../core/difficulty-matrix.service';

/**
 * An info icon that opens what each story-points value stands for, so the picker itself can show
 * just the numbers. The moving parts per value come from the difficulty matrix the server owns;
 * only the sentence saying what a moving part is is written here. It closes on Escape and on a
 * click anywhere outside it.
 */
@Component({
  selector: 'pob-points-info',
  templateUrl: './points-info.html',
  styleUrl: './points-info.scss',
  host: {
    '(document:click)': 'closeOnOutsideClick($event)',
    '(keydown.escape)': 'close()',
  },
})
export class PointsInfo {
  /** The levels of the difficulty matrix, fewest points first. */
  readonly levels = input.required<readonly DifficultyLevel[]>();
  /** Ties the button to the panel it opens; unique per card, as several cards share the page. */
  readonly panelId = input.required<string>();

  protected readonly open = signal(false);

  protected readonly matrix = inject(DifficultyMatrixService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected toggle(): void {
    this.open.update((open) => !open);
  }

  protected close(): void {
    this.open.set(false);
  }

  protected closeOnOutsideClick(event: Event): void {
    if (event.target instanceof Node && !this.host.nativeElement.contains(event.target)) {
      this.close();
    }
  }
}
