import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { FilterField } from '@health-ri/search-builder';
import type { PropertyShape } from '@health-ri/shacl-form';
import { type Observable, map } from 'rxjs';
import { ConfigService } from '../core/config.service';
import type {
  FieldPropertyShape,
  SearchField,
  SearchFieldsResponse,
  SourceReport,
} from './search-fields.model';

/** What a search can filter on across the connected sources. */
export interface SearchFields {
  /** One field per distinct property path; a path the sources disagree about is flagged. */
  fields: FilterField[];
  /** How each source fared, so a source that didn't answer isn't read as having no fields. */
  sources: SourceReport[];
}

/**
 * The fields a federated search can filter on. The server reads every connected source's SHACL
 * schemas and merges them (see `federated-catalog-server`'s `fields.rs`); this only hands the
 * result to `@health-ri/search-builder`'s UI in the shape it works with.
 */
@Service()
export class SearchFieldsService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  load(): Observable<SearchFields> {
    return this.http
      .get<SearchFieldsResponse>(`${this.config.apiBaseUrl}/api/search/fields`)
      .pipe(map((response) => this.toSearchFields(response)));
  }

  toSearchFields(response: SearchFieldsResponse): SearchFields {
    return {
      fields: response.fields.map((field) => this.toFilterField(field)),
      sources: response.sources,
    };
  }

  private toFilterField(field: SearchField): FilterField {
    return {
      path: field.path,
      origins: field.origins.map((origin) => ({
        schemaId: origin.source_id,
        schemaLabel: origin.label,
        shape: this.toPropertyShape(origin.shape),
      })),
      representativeShape: this.toPropertyShape(field.representative_shape),
      hasDatatypeConflict: field.has_datatype_conflict,
      inUse: field.in_use,
    };
  }

  /**
   * A search reads a shape's path, name, datatype, node kind and allowed values; the panel ranks
   * fields by its order and minimum count.
   */
  private toPropertyShape(shape: FieldPropertyShape): PropertyShape {
    return {
      path: shape.path,
      name: shape.name ?? null,
      datatype: shape.datatype ?? null,
      nodeKind: shape.node_kind ?? null,
      in: shape.in ?? null,
      minCount: shape.min_count ?? null,
      maxCount: null,
      order: shape.order ?? null,
      editor: null,
    };
  }
}
