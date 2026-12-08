import { Service } from '@angular/core';
import type { Source, SourceKind, SourcePayload } from './source.model';

/**
 * Where a node serves what a search is sent to: a Metadata Point its SPARQL endpoint, a federated catalog the
 * structured search it offers to the catalogs that have it as a source.
 */
const ENDPOINT_PATHS: Record<SourceKind, string> = {
  metadata_point: '/api/search/sparql',
  federated_catalog: '/api/federation/search',
};

/**
 * The rules behind the add/edit source form: what a blank form holds, how an existing source
 * fills it, how the endpoint follows the base URL and kind, and what gets sent. Kept out of the
 * form component so they can be tested directly.
 */
@Service()
export class SourceFormService {
  empty(): SourcePayload {
    return { label: '', kind: 'metadata_point', base_url: '', endpoint_url: '', active: true };
  }

  fromSource(source: Source): SourcePayload {
    return {
      label: source.label,
      kind: source.kind,
      base_url: source.base_url,
      endpoint_url: source.endpoint_url,
      active: source.active,
    };
  }

  /** The endpoint a node of this kind at `baseUrl` serves, or '' while `baseUrl` isn't a URL yet. */
  suggestEndpoint(baseUrl: string, kind: SourceKind): string {
    try {
      const url = new URL(baseUrl.trim());
      // eslint-disable-next-line security/detect-object-injection -- `kind` is the closed SourceKind union, never user input.
      return `${url.origin}${url.pathname.replace(/\/+$/, '')}${ENDPOINT_PATHS[kind]}`;
    } catch {
      return '';
    }
  }

  /**
   * Sets the base URL and keeps the endpoint in step with it, unless the endpoint has been given
   * a value of its own: it follows only while it is blank or still the suggestion for what was
   * there before.
   */
  withBaseUrl(draft: SourcePayload, baseUrl: string): SourcePayload {
    return this.following(draft, { baseUrl, kind: draft.kind });
  }

  /** Sets the kind, which changes where the node's endpoint is, so the endpoint follows it too. */
  withKind(draft: SourcePayload, kind: SourceKind): SourcePayload {
    return this.following(draft, { baseUrl: draft.base_url, kind });
  }

  private following(
    draft: SourcePayload,
    next: { baseUrl: string; kind: SourceKind },
  ): SourcePayload {
    const followsSuggestion =
      draft.endpoint_url === '' ||
      draft.endpoint_url === this.suggestEndpoint(draft.base_url, draft.kind);
    return {
      ...draft,
      base_url: next.baseUrl,
      kind: next.kind,
      endpoint_url: followsSuggestion
        ? this.suggestEndpoint(next.baseUrl, next.kind)
        : draft.endpoint_url,
    };
  }

  toPayload(draft: SourcePayload): SourcePayload {
    return {
      ...draft,
      label: draft.label.trim(),
      base_url: draft.base_url.trim(),
      endpoint_url: draft.endpoint_url.trim(),
    };
  }
}
