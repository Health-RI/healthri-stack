import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Params } from '@angular/router';
import { FacetQueryParam } from '@health-ri/search-builder';
import type { Observable } from 'rxjs';
import type { About } from '../core/about.model';
import { ConfigService } from '../core/config.service';
import { SparqlMediaType } from '../core/sparql-media-type';
import type { Summary } from '../core/summary.model';
import { ResourceDisplayService } from '../resources/resource-display.service';
import {
  FLAG_ON,
  MINE_QUERY_PARAM,
  TYPE_QUERY_PARAM,
} from '../search/search-builder/search-builder.service';

const DCAT_DATASET = 'http://www.w3.org/ns/dcat#Dataset';
const DCT_TITLE = 'http://purl.org/dc/terms/title';

/** How many rows the example query asks for: enough to see the shape of an answer. */
const EXAMPLE_ROW_LIMIT = 10;

/** The RDF formats the public API can answer in, as a developer would name them. */
const RDF_FORMAT_NAMES = ['Turtle', 'JSON-LD', 'RDF/XML'] as const;

/** One resource type in use, as a link into the catalogue narrowed to that type. */
export interface TypeLink {
  readonly iri: string;
  readonly label: string;
  readonly count: number;
  readonly queryParams: Params;
}

/** Where a developer can read this Metadata Point by machine. */
export interface DeveloperLinks {
  readonly sparqlEndpoint: string;
  readonly openApiDocument: string;
  readonly formats: readonly string[];
  /** A `curl` command that lists the first dataset titles, as a starting point. */
  readonly example: string;
}

/**
 * What the front page shows and where its links go: the Metadata Point's own description and counts from the
 * public API, and the catalogue addresses and developer examples built from them. The component
 * only lays this out.
 */
@Service()
export class HomeService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);
  private readonly display = inject(ResourceDisplayService);

  about(): Observable<About> {
    return this.http.get<About>(`${this.config.apiBaseUrl}/api/about`);
  }

  summary(): Observable<Summary> {
    return this.http.get<Summary>(`${this.config.apiBaseUrl}/api/summary`);
  }

  /** The catalogue's query for a text search; no text at all means the whole catalogue. */
  searchQueryParams(text: string): Params {
    const trimmed = text.trim();
    return trimmed === '' ? {} : { [FacetQueryParam.text]: trimmed };
  }

  /** The catalogue's query for the signed-in person's own records. */
  readonly ownRecordsQueryParams: Params = { [MINE_QUERY_PARAM]: FLAG_ON };

  /** One link per resource type in use, most common first, named the way the catalogue names it. */
  typeLinks(summary: Summary): readonly TypeLink[] {
    const labels = this.display.typeLabelsAmong(summary.resource_types.map((type) => type.iri));
    return summary.resource_types.map(({ iri, count }) => ({
      iri,
      count,
      label: labels.get(iri) ?? this.display.typeLabel(iri),
      queryParams: { [TYPE_QUERY_PARAM]: iri },
    }));
  }

  developerLinks(): DeveloperLinks {
    const endpoint = `${this.config.apiBaseUrl}/api/search/sparql`;
    return {
      sparqlEndpoint: endpoint,
      openApiDocument: `${this.config.apiBaseUrl}/api/openapi.json`,
      formats: RDF_FORMAT_NAMES,
      example: [
        `curl -G ${endpoint} \\`,
        `  -H 'Accept: ${SparqlMediaType.resultsJson}' \\`,
        `  --data-urlencode 'query=SELECT ?dataset ?title WHERE {`,
        `    ?dataset a <${DCAT_DATASET}> ; <${DCT_TITLE}> ?title`,
        `  } LIMIT ${EXAMPLE_ROW_LIMIT}'`,
      ].join('\n'),
    };
  }
}
