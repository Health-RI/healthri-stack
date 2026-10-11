import { Component, forwardRef, input } from '@angular/core';
import { SourceStatusLabel } from '../catalog-search.model';
import type { SourceReport } from '../search-fields.model';

/**
 * How each source fared, with the sources behind a nested catalog indented under it, so a source
 * that didn't answer is never mistaken for one that has nothing to find.
 */
@Component({
  selector: 'fc-source-status-list',
  // It lists itself so a nested catalog's sources can be rendered by the same component.
  imports: [forwardRef(() => SourceStatusList)],
  templateUrl: './source-status-list.html',
  styleUrl: './source-status-list.scss',
})
export class SourceStatusList {
  readonly reports = input.required<readonly SourceReport[]>();

  protected readonly statusLabel = SourceStatusLabel;
}
