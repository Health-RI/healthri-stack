import { DatePipe } from '@angular/common';
import { Component, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { TargetClassPills } from '../../shared/target-class-pills/target-class-pills';
import { SchemaService } from '../schema.service';
import { SchemaShapeDiagram } from '../schema-shape-diagram/schema-shape-diagram';

@Component({
  selector: 'fdp-schema-version-detail',
  imports: [RouterLink, DatePipe, ErrorBanner, TargetClassPills, SchemaShapeDiagram],
  templateUrl: './schema-version-detail.html',
  styleUrl: './schema-version-detail.scss',
})
export class SchemaVersionDetail {
  // Both bound from route params via `withComponentInputBinding()` - `schemaId` only for the
  // "back to versions" link, `version` (the version *string*, e.g. "1.0.0" - not the row's own
  // uuid `id`) to actually fetch this specific version, matching the server's own
  // `/metadata-schemas/{schema_id}/versions/{version}` addressing.
  readonly schemaId = input.required<string>();
  readonly version = input.required<string>();

  private readonly schemaService = inject(SchemaService);

  protected readonly summary = rxResource({
    params: () => ({ schemaId: this.schemaId(), version: this.version() }),
    stream: ({ params }) => this.schemaService.getVersion(params.schemaId, params.version),
  });

  protected readonly shaclDocument = rxResource({
    params: () => ({ schemaId: this.schemaId(), version: this.version() }),
    stream: ({ params }) =>
      this.schemaService.getVersionShaclDocument(params.schemaId, params.version),
  });
}
