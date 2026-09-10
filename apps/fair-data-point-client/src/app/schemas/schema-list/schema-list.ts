import { DatePipe } from '@angular/common';
import { Component, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { SchemaService } from '../schema.service';

@Component({
  selector: 'fdp-schema-list',
  imports: [RouterLink, DatePipe, ErrorBanner],
  templateUrl: './schema-list.html',
  styleUrl: './schema-list.scss',
})
export class SchemaList {
  private readonly schemaService = inject(SchemaService);

  protected readonly schemas = rxResource({
    stream: () => this.schemaService.list(),
  });
}
