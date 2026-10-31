import { TestBed } from '@angular/core/testing';
import type { Facet, ServiceSummary } from '../core/content.model';
import {
  EMPTY_SELECTION,
  SERVICES_PAGE_SIZE,
  ServiceFilterService,
  ServiceQueryParam,
} from './service-filter.service';

const FACETS: Facet[] = [
  {
    id: 'roles',
    label: 'Rol',
    values: [
      { id: '1', label: 'Datagebruiker' },
      { id: '2', label: 'Datahouder' },
    ],
  },
  {
    id: 'providers',
    label: 'Provider',
    values: [
      { id: '7', label: 'SURF' },
      { id: '8', label: 'UMCG' },
    ],
  },
];

function service(
  title: string,
  facets: ServiceSummary['facets'],
  description = '',
): ServiceSummary {
  return { path: `/services/${title}`, title, category: 'Tools', description, logos: [], facets };
}

const SERVICES = [
  service('alpha', { roles: ['1'], providers: ['7'] }),
  service('beta', { roles: ['1', '2'], providers: ['8'] }),
  service('gamma', { roles: ['2'], providers: ['7'] }, 'Een patiënt portaal'),
];

describe('ServiceFilterService', () => {
  let filters: ServiceFilterService;

  beforeEach(() => {
    filters = TestBed.inject(ServiceFilterService);
  });

  describe('parse and toQueryParams', () => {
    it('reads the previous portal’s numbered facet parameters', () => {
      const selection = filters.parse({
        'f[0]': 'roles:1',
        'f[1]': 'providers:7',
        'f[2]': 'providers:8',
        [ServiceQueryParam.search]: 'data',
        [ServiceQueryParam.page]: '2',
      });
      expect(selection).toEqual({
        facets: { roles: ['1'], providers: ['7', '8'] },
        query: 'data',
        page: 2,
      });
    });

    it('round-trips a selection', () => {
      const selection = { facets: { roles: ['1'], providers: ['7'] }, query: 'x', page: 3 };
      expect(filters.parse(filters.toQueryParams(selection))).toEqual(selection);
    });

    it('ignores malformed entries and bad page numbers', () => {
      const selection = filters.parse({ 'f[0]': 'nocolon', other: 'roles:1', page: '-4' });
      expect(selection).toEqual(EMPTY_SELECTION);
    });

    it('cannot be pointed at the object prototype by a crafted facet id', () => {
      const selection = filters.parse({ 'f[0]': '__proto__:x', 'f[1]': 'constructor:y' });
      expect(Object.getPrototypeOf(selection.facets)).toBe(Object.prototype);
      expect(({} as Record<string, unknown>)['x']).toBeUndefined();
      expect(filters.filter(SERVICES, selection)).toEqual([]);
      expect(filters.isSelected(selection, 'toString', 'y')).toBe(false);
      expect(() => filters.toggle(selection, '__proto__', 'x')).not.toThrow();
    });
  });

  describe('toggle', () => {
    it('adds a value, removes it again, and starts over from the first page', () => {
      const added = filters.toggle({ ...EMPTY_SELECTION, page: 4 }, 'roles', '1');
      expect(added).toEqual({ facets: { roles: ['1'] }, query: '', page: 0 });
      expect(filters.toggle(added, 'roles', '1').facets).toEqual({});
    });
  });

  describe('filter', () => {
    it('treats values within a facet as alternatives', () => {
      const titles = filters
        .filter(SERVICES, { ...EMPTY_SELECTION, facets: { roles: ['1', '2'] } })
        .map((s) => s.title);
      expect(titles).toEqual(['alpha', 'beta', 'gamma']);
    });

    it('requires every facet to match', () => {
      const titles = filters
        .filter(SERVICES, { ...EMPTY_SELECTION, facets: { roles: ['2'], providers: ['7'] } })
        .map((s) => s.title);
      expect(titles).toEqual(['gamma']);
    });

    it('searches accent- and case-insensitively across the words typed', () => {
      expect(
        filters.filter(SERVICES, { ...EMPTY_SELECTION, query: 'PATIENT portaal' }),
      ).toHaveLength(1);
      expect(filters.filter(SERVICES, { ...EMPTY_SELECTION, query: 'nothing' })).toHaveLength(0);
    });
  });

  describe('counts', () => {
    it('counts what choosing each value would show, ignoring that facet’s own choice', () => {
      const counts = filters.counts(SERVICES, FACETS, {
        ...EMPTY_SELECTION,
        facets: { roles: ['2'] },
      });
      // Providers are counted among the Datahouder services (beta, gamma).
      expect(counts.get('providers:7')).toBe(1);
      expect(counts.get('providers:8')).toBe(1);
      // Roles are counted across every service, since roles is the facet being chosen from.
      expect(counts.get('roles:1')).toBe(2);
      expect(counts.get('roles:2')).toBe(2);
    });
  });

  describe('paginate', () => {
    const many = Array.from({ length: SERVICES_PAGE_SIZE + 1 }, (_, i) => service(`s${i}`, {}));

    it('splits into pages of the overview’s size', () => {
      expect(filters.paginate(many, 0)).toMatchObject({ pageCount: 2 });
      expect(filters.paginate(many, 0).items).toHaveLength(SERVICES_PAGE_SIZE);
      expect(filters.paginate(many, 1).items).toHaveLength(1);
    });

    it('clamps a page past the end and always has one page', () => {
      expect(filters.paginate(many, 99).items).toHaveLength(1);
      expect(filters.paginate([], 0)).toEqual({ items: [], pageCount: 1 });
    });
  });
});
