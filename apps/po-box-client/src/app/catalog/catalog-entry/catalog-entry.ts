import { Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Button } from '@health-ri/ui';
import { BoardsPipe } from '../../core/boards.pipe';
import type { StoredCatalogEntry } from '../../core/catalog.model';

/** One project or repository on the overview: what it is, where its tickets go, Edit and Remove. */
@Component({
  selector: 'pob-catalog-entry',
  imports: [Button, RouterLink, BoardsPipe],
  templateUrl: './catalog-entry.html',
  styleUrl: './catalog-entry.scss',
})
export class CatalogEntryItem {
  readonly entry = input.required<StoredCatalogEntry>();

  /** The keys of the Jira projects its tickets go to, which is what the boards pipe names. */
  protected readonly boards = computed(() =>
    this.entry().jira_projects.map((board) => board.project_key),
  );

  /** Asks to remove this entry; the page asks the person to confirm. */
  readonly removeRequested = output();
}
