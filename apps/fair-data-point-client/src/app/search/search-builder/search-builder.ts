import { Component, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FilterRowsEditor } from '@health-ri/search-builder-ui';
import { Select } from '@health-ri/ui';
import { ResourceSummaryTable } from '../../resources/resource-summary-table/resource-summary-table';
import { SchemaService } from '../../schemas/schema.service';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { SearchBuilderService } from './search-builder.service';

/**
 * Container for the filter-row search builder: a schema picker, the filter rows
 * (`@health-ri/search-builder-ui`'s `sb-filter-rows-editor`), and the resulting resource list. All
 * state lives in the injected `SearchBuilderService` (shared with `search-page`'s "Advanced" tab,
 * which reads the same instance for its generated-query preview) - this component only wires
 * template events to it.
 */
@Component({
  selector: 'fdp-search-builder',
  imports: [ErrorBanner, ResourceSummaryTable, FilterRowsEditor, Select],
  templateUrl: './search-builder.html',
  styleUrl: './search-builder.scss',
})
export class SearchBuilder {
  protected readonly service = inject(SearchBuilderService);

  private readonly schemaService = inject(SchemaService);
  protected readonly schemas = rxResource({ stream: () => this.schemaService.list() });

  protected readonly suggestValues = (fieldPath: string, prefix: string) =>
    this.service.suggestValues(fieldPath, prefix);

  protected onSelectedSchemaIdsChange(event: Event): void {
    const { selectedOptions } = event.target as HTMLSelectElement;
    this.service.setSelectedSchemaIds(Array.from(selectedOptions, (option) => option.value));
  }
}
