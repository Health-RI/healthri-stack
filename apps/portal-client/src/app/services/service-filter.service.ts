import { Service } from '@angular/core';
import type { Params } from '@angular/router';
import type { Facet, ServiceSummary } from '../core/content.model';

/** The query parameters of a filtered overview. They are the ones the previous portal used
 * (`?f[0]=roles:58&rendered_item=text&page=1`), so links to a filtered list keep working. */
export const ServiceQueryParam = {
  facet: 'f',
  search: 'rendered_item',
  page: 'page',
} as const;

export const SERVICES_PAGE_SIZE = 12;

const FACET_SEPARATOR = ':';

/** Whether a query parameter name is one of the numbered facet entries (`f[0]`, `f[1]`, …). */
function isFacetParam(name: string): boolean {
  return name.startsWith(`${ServiceQueryParam.facet}[`) && name.endsWith(']');
}

/** The values chosen for a facet. Facet ids come from the URL, so only the object's own entries
 * count: `?f[0]=__proto__:x` must not reach `Object.prototype`. */
function valuesOf(
  facets: Readonly<Record<string, readonly string[]>>,
  facet: string,
): readonly string[] {
  // eslint-disable-next-line security/detect-object-injection -- guarded by the own-property check.
  return Object.hasOwn(facets, facet) ? facets[facet] : [];
}

export interface ServiceSelection {
  /** The selected value ids of each facet, by facet id. */
  readonly facets: Readonly<Record<string, readonly string[]>>;
  readonly query: string;
  /** Zero-based, as in the previous portal's `?page=`. */
  readonly page: number;
}

export const EMPTY_SELECTION: ServiceSelection = { facets: {}, query: '', page: 0 };

export interface ServicePage {
  readonly items: readonly ServiceSummary[];
  readonly pageCount: number;
}

/** Filtering and paging of the services overview. Values within one facet are alternatives
 * (a service by either of two providers); different facets all have to match. */
@Service()
export class ServiceFilterService {
  parse(params: Params): ServiceSelection {
    const chosen = new Map<string, string[]>();
    for (const [key, raw] of Object.entries(params)) {
      if (!isFacetParam(key)) {
        continue;
      }
      for (const entry of [raw].flat()) {
        const [facet, value] = String(entry).split(FACET_SEPARATOR);
        if (facet && value) {
          chosen.set(facet, [...(chosen.get(facet) ?? []), value]);
        }
      }
    }
    const page = Number(params[ServiceQueryParam.page]);
    return {
      // `fromEntries` defines own properties, so no key can set the prototype.
      facets: Object.fromEntries(chosen),
      query: String(params[ServiceQueryParam.search] ?? ''),
      page: Number.isInteger(page) && page > 0 ? page : 0,
    };
  }

  toQueryParams(selection: ServiceSelection): Params {
    const params: Params = {};
    Object.entries(selection.facets)
      .flatMap(([facet, values]) => values.map((value) => `${facet}${FACET_SEPARATOR}${value}`))
      .forEach((entry, index) => {
        params[`${ServiceQueryParam.facet}[${index}]`] = entry;
      });
    if (selection.query !== '') {
      params[ServiceQueryParam.search] = selection.query;
    }
    if (selection.page > 0) {
      params[ServiceQueryParam.page] = selection.page;
    }
    return params;
  }

  /** Adds or removes one facet value; the list starts over from its first page. */
  toggle(selection: ServiceSelection, facet: string, value: string): ServiceSelection {
    const current = valuesOf(selection.facets, facet);
    const next = current.includes(value)
      ? current.filter((existing) => existing !== value)
      : [...current, value];
    const others = Object.entries(selection.facets).filter(([id]) => id !== facet);
    return {
      ...selection,
      facets: Object.fromEntries(next.length > 0 ? [...others, [facet, next]] : others),
      page: 0,
    };
  }

  isSelected(selection: ServiceSelection, facet: string, value: string): boolean {
    return valuesOf(selection.facets, facet).includes(value);
  }

  filter(services: readonly ServiceSummary[], selection: ServiceSelection): ServiceSummary[] {
    return services.filter(
      (service) =>
        this.matchesQuery(service, selection.query) && this.matchesFacets(service, selection),
    );
  }

  /** How many services each facet value would show if chosen: the services matching the search
   * and every *other* facet's choice, that have the value. Keyed `facet:value`. */
  counts(
    services: readonly ServiceSummary[],
    facets: readonly Facet[],
    selection: ServiceSelection,
  ): Map<string, number> {
    const counts = new Map<string, number>();
    for (const facet of facets) {
      const candidates = services.filter(
        (service) =>
          this.matchesQuery(service, selection.query) &&
          this.matchesFacets(service, selection, facet.id),
      );
      for (const value of facet.values) {
        counts.set(
          `${facet.id}${FACET_SEPARATOR}${value.id}`,
          candidates.filter((service) => valuesOf(service.facets, facet.id).includes(value.id))
            .length,
        );
      }
    }
    return counts;
  }

  paginate(items: readonly ServiceSummary[], page: number): ServicePage {
    const pageCount = Math.max(1, Math.ceil(items.length / SERVICES_PAGE_SIZE));
    const index = Math.min(page, pageCount - 1);
    return {
      items: items.slice(index * SERVICES_PAGE_SIZE, (index + 1) * SERVICES_PAGE_SIZE),
      pageCount,
    };
  }

  private matchesFacets(
    service: ServiceSummary,
    selection: ServiceSelection,
    ignoredFacet?: string,
  ): boolean {
    return Object.entries(selection.facets).every(
      ([facet, values]) =>
        facet === ignoredFacet ||
        values.some((value) => valuesOf(service.facets, facet).includes(value)),
    );
  }

  private matchesQuery(service: ServiceSummary, query: string): boolean {
    const terms = fold(query).split(/\s+/).filter(Boolean);
    if (terms.length === 0) {
      return true;
    }
    const haystack = fold(`${service.title} ${service.category} ${service.description}`);
    return terms.every((term) => haystack.includes(term));
  }
}

/** Lower case with accents removed, so a search for "patient" finds "patiënt". */
function fold(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}
