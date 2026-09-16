import { DatePipe } from '@angular/common';
import { Component, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { TargetClassPills } from '../../shared/target-class-pills/target-class-pills';
import { SchemaService } from '../schema.service';

@Component({
  selector: 'fdp-schema-detail',
  imports: [RouterLink, DatePipe, ErrorBanner, TargetClassPills],
  templateUrl: './schema-detail.html',
  styleUrl: './schema-detail.scss',
})
export class SchemaDetail {
  // Bound from the `:id` route param via `withComponentInputBinding()` (see app.config.ts) —
  // no ActivatedRoute injection needed.
  readonly id = input.required<string>();

  private readonly schemaService = inject(SchemaService);

  protected readonly schema = rxResource({
    params: () => ({ id: this.id() }),
    stream: ({ params }) => this.schemaService.get(params.id),
  });

  protected readonly shaclDocument = rxResource({
    params: () => ({ id: this.id() }),
    stream: ({ params }) => this.schemaService.getShaclDocument(params.id),
  });
}
