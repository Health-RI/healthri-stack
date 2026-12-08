import { Component, computed, inject, input } from '@angular/core';
import { ResourceDisplayService } from '../resource-display.service';

/**
 * Text with every occurrence of a search term marked, built from plain text segments (never bound
 * HTML), so whatever a resource's author wrote renders as text.
 */
@Component({
  selector: 'mdp-highlighted-text',
  templateUrl: './highlighted-text.html',
  styleUrl: './highlighted-text.scss',
})
export class HighlightedText {
  readonly text = input.required<string>();
  readonly term = input('');

  private readonly display = inject(ResourceDisplayService);
  protected readonly segments = computed(() => this.display.highlight(this.text(), this.term()));
}
