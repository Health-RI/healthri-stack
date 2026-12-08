import { DatePipe } from '@angular/common';
import { Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HighlightedText } from '../highlighted-text/highlighted-text';
import { ResourceDisplayService } from '../resource-display.service';
import type { ResourceSummary } from '../resource.model';

/**
 * Resources as cards: what each is called, what kind of thing it is, which schemas it conforms
 * to, a line of description and who owns it. A search term is highlighted where it matched, and
 * when it matched somewhere other than the title or description the excerpt says where.
 */
@Component({
  selector: 'mdp-resource-card-list',
  imports: [RouterLink, DatePipe, HighlightedText],
  templateUrl: './resource-card-list.html',
  styleUrl: './resource-card-list.scss',
})
export class ResourceCardList {
  readonly resources = input.required<readonly ResourceSummary[]>();
  /** The text search the list was filtered by, highlighted in each card. */
  readonly searchTerm = input('');

  protected readonly display = inject(ResourceDisplayService);
}
