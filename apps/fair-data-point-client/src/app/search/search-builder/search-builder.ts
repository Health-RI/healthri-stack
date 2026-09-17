import { Component, type ElementRef, inject, viewChild } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Button, Select } from '@health-ri/ui';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { ResourceSummaryTable } from '../../resources/resource-summary-table/resource-summary-table';
import { SchemaService } from '../../schemas/schema.service';
import { FilterRow } from './filter-row/filter-row';
import { SearchBuilderService } from './search-builder.service';

/**
 * Container for the filter-row search builder: a schema picker, one `fdp-filter-row` per current
 * row, and the resulting resource list. All state lives in the injected `SearchBuilderService`
 * (shared with `search-page`'s "Advanced" tab, which reads the same instance for its
 * generated-query preview) — this component only wires template events to it.
 */
@Component({
  selector: 'fdp-search-builder',
  imports: [ErrorBanner, ResourceSummaryTable, FilterRow, Button, Select],
  templateUrl: './search-builder.html',
  styleUrl: './search-builder.scss',
})
export class SearchBuilder {
  protected readonly service = inject(SearchBuilderService);

  private readonly schemaService = inject(SchemaService);
  protected readonly schemas = rxResource({ stream: () => this.schemaService.list() });

  // Native constraint validation (e.g. a "uri" field's `type="url"`) only ever runs via a form's
  // `reportValidity()` — same pattern as `resource-editor`'s own `#resourceForm`.
  private readonly builderForm = viewChild<ElementRef<HTMLFormElement>>('builderForm');

  protected onSelectedSchemaIdsChange(event: Event): void {
    const { selectedOptions } = event.target as HTMLSelectElement;
    this.service.setSelectedSchemaIds(Array.from(selectedOptions, (option) => option.value));
  }

  protected search(): void {
    if (this.builderForm()?.nativeElement.reportValidity() === false) {
      return;
    }
    this.service.search();
  }
}
