import { Component, ElementRef, computed, inject, linkedSignal, viewChild } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  type FacetSearch,
  EMPTY_FACET_SEARCH,
  isFacetSearchEmpty,
  withText,
} from '@health-ri/search-builder';
import { type CountNoun, FacetPanel, SearchSummary } from '@health-ri/search-builder-ui';
import {
  Banner,
  Button,
  Checkbox,
  PageSize,
  Pagination,
  type PaginationLabels,
  Select,
  TextField,
} from '@health-ri/ui';
import { MeService } from '../core/me.service';
import { ResourceCardList } from '../resources/resource-card-list/resource-card-list';
import { ResourceDisplayService } from '../resources/resource-display.service';
import { SchemaService } from '../schemas/schema.service';
import {
  type CatalogueFilters,
  type CataloguePaging,
  PAGE_SIZES,
  SearchBuilderService,
} from '../search/search-builder/search-builder.service';
import { CATALOGUE_SORT_OPTIONS, catalogueSortFromKey } from './catalogue-sort';

const RESOURCES: CountNoun = { one: 'resource', other: 'resources' };

/** Nothing narrowed: what "clear all" returns to. The order is how it is shown, not a filter. */
const NO_FILTERS: Omit<CatalogueFilters, 'sort'> = {
  search: EMPTY_FACET_SEARCH,
  schemaIds: [],
  type: null,
  mine: false,
  noSchema: false,
  updatedBefore: null,
};

const PAGINATION_LABELS: PaginationLabels = { previous: 'Previous', next: 'Next', page: 'Page' };

const FIRST_PAGE = 1;

/**
 * The one place to find resources: a text search, a type, "my resources", the schemas and the
 * fields those schemas declare. Everything the user chooses lives in the URL (read by the injected
 * `SearchBuilderService`, which also does the work); this component only turns a change into a
 * navigation and lays the results out.
 */
@Component({
  selector: 'fdp-catalogue',
  imports: [
    Banner,
    Button,
    Checkbox,
    FacetPanel,
    PageSize,
    Pagination,
    ResourceCardList,
    RouterLink,
    SearchSummary,
    Select,
    TextField,
  ],
  templateUrl: './catalogue.html',
  styleUrl: './catalogue.scss',
})
export class Catalogue {
  protected readonly service = inject(SearchBuilderService);
  protected readonly display = inject(ResourceDisplayService);
  protected readonly resources = RESOURCES;
  protected readonly sortOptions = CATALOGUE_SORT_OPTIONS;
  protected readonly pageSizes = PAGE_SIZES;
  protected readonly paginationLabels = PAGINATION_LABELS;

  private readonly schemaService = inject(SchemaService);
  private readonly meService = inject(MeService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly schemas = rxResource({ stream: () => this.schemaService.list() });
  protected readonly me = rxResource({ stream: () => this.meService.get() });

  private readonly resultsRegion = viewChild<ElementRef<HTMLElement>>('results');

  /** The name of each type the filter offers, told apart where two would read the same. */
  protected readonly typeLabels = computed(() =>
    this.display.typeLabelsAmong((this.service.resourceTypes.value() ?? []).map((t) => t.iri)),
  );

  /** What is typed in the search box, until it is submitted. */
  protected readonly textDraft = linkedSignal(() => this.service.filters().search.text);

  protected hasActiveFilters(filters: CatalogueFilters): boolean {
    return (
      !isFacetSearchEmpty(filters.search) ||
      filters.schemaIds.length > 0 ||
      filters.type !== null ||
      filters.mine ||
      filters.noSchema ||
      filters.updatedBefore !== null
    );
  }

  protected onTextInput(event: Event): void {
    this.textDraft.set((event.target as HTMLInputElement).value);
  }

  protected submitText(event: Event): void {
    event.preventDefault();
    this.onSearchChange(withText(this.service.filters().search, this.textDraft()));
  }

  protected onTypeChange(event: Event): void {
    const { value } = event.target as HTMLSelectElement;
    this.navigate({ type: value === '' ? null : value });
  }

  protected onMineChange(event: Event): void {
    this.navigate({ mine: (event.target as HTMLInputElement).checked });
  }

  protected onSelectedSchemaIdsChange(event: Event): void {
    const { selectedOptions } = event.target as HTMLSelectElement;
    this.navigate({ schemaIds: Array.from(selectedOptions, (option) => option.value) });
  }

  /** "No schema" and a list of schemas exclude each other, so turning it on empties the list. */
  protected onNoSchemaChange(event: Event): void {
    const noSchema = (event.target as HTMLInputElement).checked;
    this.navigate(noSchema ? { noSchema, schemaIds: [] } : { noSchema });
  }

  protected onUpdatedBeforeChange(event: Event): void {
    const { value } = event.target as HTMLInputElement;
    this.navigate({ updatedBefore: value === '' ? null : value });
  }

  protected onSortChange(event: Event): void {
    this.navigate({ sort: catalogueSortFromKey((event.target as HTMLSelectElement).value) });
  }

  protected onPageChange(page: number): void {
    this.navigate({}, { ...this.service.paging(), page });
    this.resultsRegion()?.nativeElement.scrollIntoView({ block: 'start' });
  }

  protected onPageSizeChange(pageSize: number): void {
    this.navigate({}, { page: FIRST_PAGE, pageSize });
  }

  protected onSearchChange(search: FacetSearch): void {
    this.navigate({ search });
  }

  protected clearAll(): void {
    this.navigate(NO_FILTERS);
  }

  /**
   * Moves the URL by `change`. Narrowing or reordering starts again at the first page (the page the
   * reader was on may not exist any more); `paging` says otherwise for a change of page itself.
   */
  private navigate(
    change: Partial<CatalogueFilters>,
    paging: CataloguePaging = { ...this.service.paging(), page: FIRST_PAGE },
  ): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: this.service.queryParams({ ...this.service.filters(), ...change }, paging),
    });
  }
}
