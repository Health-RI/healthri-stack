import { Service } from '@angular/core';
import type { Source, SourcePayload } from './source.model';

/** Where both an FDP and a federated catalog serve their SPARQL endpoint. */
const SPARQL_ENDPOINT_PATH = '/api/search/sparql';

/**
 * The rules behind the add/edit source form: what a blank form holds, how an existing source
 * fills it, how the SPARQL endpoint follows the base URL, and what gets sent. Kept out of the
 * form component so they can be tested directly.
 */
@Service()
export class SourceFormService {
  empty(): SourcePayload {
    return { label: '', kind: 'fdp', base_url: '', sparql_endpoint_url: '', active: true };
  }

  fromSource(source: Source): SourcePayload {
    return {
      label: source.label,
      kind: source.kind,
      base_url: source.base_url,
      sparql_endpoint_url: source.sparql_endpoint_url,
      active: source.active,
    };
  }

  /** The SPARQL endpoint a node at `baseUrl` serves, or '' while `baseUrl` isn't a URL yet. */
  suggestSparqlEndpoint(baseUrl: string): string {
    try {
      const url = new URL(baseUrl.trim());
      return `${url.origin}${url.pathname.replace(/\/+$/, '')}${SPARQL_ENDPOINT_PATH}`;
    } catch {
      return '';
    }
  }

  /**
   * Sets the base URL and keeps the SPARQL endpoint in step with it, unless the endpoint has been
   * given a value of its own: it follows only while it is blank or still the suggestion for the
   * previous base URL.
   */
  withBaseUrl(draft: SourcePayload, baseUrl: string): SourcePayload {
    const followsBaseUrl =
      draft.sparql_endpoint_url === '' ||
      draft.sparql_endpoint_url === this.suggestSparqlEndpoint(draft.base_url);
    return {
      ...draft,
      base_url: baseUrl,
      sparql_endpoint_url: followsBaseUrl
        ? this.suggestSparqlEndpoint(baseUrl)
        : draft.sparql_endpoint_url,
    };
  }

  toPayload(draft: SourcePayload): SourcePayload {
    return {
      ...draft,
      label: draft.label.trim(),
      base_url: draft.base_url.trim(),
      sparql_endpoint_url: draft.sparql_endpoint_url.trim(),
    };
  }
}
