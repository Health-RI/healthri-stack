import { DatePipe } from '@angular/common';
import { Component, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { ResourceService } from '../resource.service';

@Component({
  selector: 'fdp-resource-detail',
  imports: [RouterLink, DatePipe, ErrorBanner],
  templateUrl: './resource-detail.html',
  styleUrl: './resource-detail.scss',
})
export class ResourceDetail {
  // Both bound from route params via `withComponentInputBinding()` — `schemaId` only for the
  // "back to resources" link, `id` to actually fetch the resource (resources are addressed
  // directly by their own id, independent of which schema they belong to).
  readonly schemaId = input.required<string>();
  readonly id = input.required<string>();

  private readonly resourceService = inject(ResourceService);

  protected readonly resource = rxResource({
    params: () => ({ id: this.id() }),
    stream: ({ params }) => this.resourceService.get(params.id),
  });

  protected readonly rdfDocument = rxResource({
    params: () => ({ id: this.id() }),
    stream: ({ params }) => this.resourceService.getRdfDocument(params.id),
  });
}
