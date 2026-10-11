import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import { type FilterField, mergeFilterFields } from '@health-ri/search-builder';
import { parsePropertyShapes } from '@health-ri/shacl-form';
import { type Observable, map } from 'rxjs';
import { ConfigService } from '../core/config.service';
import type { SearchSchemasResponse, SourceReport } from './search-fields.model';

/** What a search can filter on across the connected sources. */
export interface SearchFields {
  /** One field per distinct property path; a path the sources disagree about is flagged. */
  fields: FilterField[];
  /** How each source fared, so a source that didn't answer isn't read as having no fields. */
  sources: SourceReport[];
}

/**
 * The filter fields a federated search offers: the SHACL schemas every connected source
 * publishes, parsed into property shapes and merged by property path. The catalog knows no
 * vocabulary of its own - a field exists because some source's schema declares it.
 */
@Service()
export class SearchFieldsService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  load(): Observable<SearchFields> {
    return this.http
      .get<SearchSchemasResponse>(`${this.config.apiBaseUrl}/api/search/schemas`)
      .pipe(map((response) => this.merge(response)));
  }

  /** Each source counts as one schema, so a field shows which sources declare it. */
  merge(response: SearchSchemasResponse): SearchFields {
    const perSchema = response.schemas.map((schemas) => ({
      schemaId: schemas.source_id,
      schemaLabel: schemas.label,
      shapes: parsePropertyShapes(schemas.shacl_document, schemas.target_classes),
    }));
    return { fields: mergeFilterFields(perSchema), sources: response.sources };
  }
}
