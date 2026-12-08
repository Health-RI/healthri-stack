import { Component, ElementRef, computed, inject, linkedSignal, viewChild } from '@angular/core';
import { MeService } from '../core/me.service';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  type FacetSearch,
  EMPTY_FACET_SEARCH,
  isFacetSearchEmpty,
  withText,
} from '@health-ri/search-builder';
import { type CountNoun, FacetPanel, SearchSummary } from '@health-ri/search-builder-ui';
import { Banner, Button, Checkbox, PageSize, Pagination, Select, TextField } from '@health-ri/ui';
import { FIRST_PAGE, PAGINATION_LABELS, PAGE_SIZES } from '../core/list-paging';
import { ResourceCardList } from '../resources/resource-card-list/resource-card-list';
import { ResourceDisplayService } from '../resources/resource-display.service';
import { SchemaPicker } from '../shared/schema-picker/schema-picker';
import {
  type CatalogueFilters,
  type CataloguePaging,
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
  noDescription: false,
  outdatedSchema: false,
  updatedBefore: null,
};

/**
 * The one place to find resources: a text search, a type, "my resources", the schemas and the
 * fields those schemas declare. Everything the user chooses lives in the URL (read by the injected
 * `SearchBuilderService`, which also does the work); this component only turns a change into a
 * navigation and lays the results out.
 */
@Component({
  selector: 'mdp-catalogue',
  imports: [
    Banner,
    Button,
    Checkbox,
    FacetPanel,
    PageSize,
    Pagination,
    ResourceCardList,
    RouterLink,
    SchemaPicker,
    SearchSummary,
    Select,
    TextField,
  ],
  templateUrl: './catalogue.html',
  styleUrl: './catalogue.scss',
})
export class Catalogue {
  /** Whether someone is signed in: creating, and keeping records in order, need an account. */
  protected readonly signedIn = inject(MeService).signedIn;

  protected readonly service = inject(SearchBuilderService);
  protected readonly display = inject(ResourceDisplayService);
  protected readonly resources = RESOURCES;
  protected readonly sortOptions = CATALOGUE_SORT_OPTIONS;
  protected readonly pageSizes = PAGE_SIZES;
  protected readonly paginationLabels = PAGINATION_LABELS;

  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  private readonly resultsRegion = viewChild<ElementRef<HTMLElement>>('results');

  /** The name of each type the filter offers, told apart where two would read the same. */
  protected readonly typeLabels = computed(() =>
    this.display.typeLabelsAmong((this.service.resourceTypes.value() ?? []).map((t) => t.iri)),
  );

  /**
   * Whether the record-keeping filters are unfolded: open while one of them is on, and once open
   * kept open (turning the last one off should not fold the box away under the reader's hand)
   * until the reader closes it.
   */
  protected readonly recordKeepingOpen = linkedSignal<boolean, boolean>({
    source: this.service.recordKeepingActive,
    computation: (active, previous) => active || (previous?.value ?? false),
  });

  protected onRecordKeepingToggle(event: Event): void {
    this.recordKeepingOpen.set((event.target as HTMLDetailsElement).open);
  }

  /** What is typed in the search box, until it is submitted. */
  protected readonly textDraft = linkedSignal(() => this.service.filters().search.text);

  protected hasActiveFilters(filters: CatalogueFilters): boolean {
    return (
      !isFacetSearchEmpty(filters.search) ||
      filters.schemaIds.length > 0 ||
      filters.type !== null ||
      filters.mine ||
      filters.noSchema ||
      filters.noDescription ||
      filters.outdatedSchema ||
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

  protected onSelectedSchemaIdsChange(schemaIds: string[]): void {
    this.navigate({ schemaIds });
  }

  /** "No schema" and a list of schemas exclude each other, so turning it on empties the list. */
  protected onNoSchemaChange(event: Event): void {
    const noSchema = (event.target as HTMLInputElement).checked;
    this.navigate(noSchema ? { noSchema, schemaIds: [], outdatedSchema: false } : { noSchema });
  }

  protected onNoDescriptionChange(event: Event): void {
    this.navigate({ noDescription: (event.target as HTMLInputElement).checked });
  }

  /** An outdated schema means there is one, so it cannot be combined with "no schema". */
  protected onOutdatedSchemaChange(event: Event): void {
    const outdatedSchema = (event.target as HTMLInputElement).checked;
    this.navigate(outdatedSchema ? { outdatedSchema, noSchema: false } : { outdatedSchema });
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
