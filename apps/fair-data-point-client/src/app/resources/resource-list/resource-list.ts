import { DatePipe } from '@angular/common';
import { Component, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { ResourceService } from '../resource.service';

@Component({
  selector: 'fdp-resource-list',
  imports: [RouterLink, DatePipe, ErrorBanner],
  templateUrl: './resource-list.html',
  styleUrl: './resource-list.scss',
})
export class ResourceList {
  // Bound from the `:schemaId` route param via `withComponentInputBinding()` (see
  // app.config.ts) — same pattern as SchemaDetail's `id`.
  readonly schemaId = input.required<string>();

  private readonly resourceService = inject(ResourceService);

  protected readonly resources = rxResource({
    params: () => ({ schemaId: this.schemaId() }),
    stream: ({ params }) => this.resourceService.listForSchema(params.schemaId),
  });
}
