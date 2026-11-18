import { Component, computed, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { of } from 'rxjs';
import { ResourceDisplayService } from '../resource-display.service';
import type { ResourceSummary } from '../resource.model';
import { ResourceService } from '../resource.service';

/**
 * Names the other records that describe the same dataset as `resource` (the same subject IRI),
 * so two descriptions of one dataset that may disagree are seen side by side instead of found by
 * reading the RDF. Shows nothing when there are none, which is the normal case.
 */
@Component({
  selector: 'fdp-other-records',
  imports: [RouterLink],
  templateUrl: './other-records.html',
  styleUrl: './other-records.scss',
})
export class OtherRecords {
  readonly resource = input.required<ResourceSummary>();

  protected readonly display = inject(ResourceDisplayService);
  private readonly resourceService = inject(ResourceService);

  protected readonly others = rxResource({
    params: () => {
      const { id, subject_iri: subjectIri } = this.resource();
      return subjectIri ? { id, subjectIri } : null;
    },
    stream: ({ params }) =>
      params === null
        ? of(null)
        : this.resourceService.otherRecordsOf(params.subjectIri, params.id),
  });

  /** How many of the others are not named in the list. */
  protected readonly unnamed = computed(() => {
    const page = this.others.value();
    return page ? page.total - page.items.length : 0;
  });
}
