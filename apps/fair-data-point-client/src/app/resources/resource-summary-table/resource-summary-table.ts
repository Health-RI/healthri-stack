import { DatePipe } from '@angular/common';
import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ResourceSummary } from '../resource.model';

@Component({
  selector: 'fdp-resource-summary-table',
  imports: [RouterLink, DatePipe],
  templateUrl: './resource-summary-table.html',
  styleUrl: './resource-summary-table.scss',
})
export class ResourceSummaryTable {
  readonly resources = input.required<ResourceSummary[]>();

  /** The detail-page route for one resource — defaults to the top-level `/resources/:id` route. */
  readonly resourceLink = input<(resourceId: string) => (string | undefined)[]>((resourceId) => [
    '/resources',
    resourceId,
  ]);
}
