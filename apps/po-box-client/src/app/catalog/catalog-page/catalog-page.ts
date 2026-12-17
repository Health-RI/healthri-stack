import { DatePipe } from '@angular/common';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Banner, Button, PageSize, Pagination } from '@health-ri/ui';
import { CatalogEditing } from '../../core/catalog-editing.service';
import {
  PROJECT_KIND,
  PRODUCT_KIND,
  type ProductChange,
  type StoredCatalogEntry,
} from '../../core/catalog.model';
import { CatalogService } from '../../core/catalog.service';
import {
  CHANGES_PAGE_SIZES,
  CHANGES_PAGINATION_LABELS,
  PAGE_QUERY_PARAM,
  PAGE_SIZE_QUERY_PARAM,
  changesPagingQuery,
  requestedChangesPage,
  requestedChangesPageSize,
} from '../../core/changes-paging';
import { ProductService } from '../../core/product.service';
import { CatalogEntryItem } from '../catalog-entry/catalog-entry';
import { CatalogRemoveDialog } from '../catalog-remove-dialog/catalog-remove-dialog';

const MILLISECONDS_PER_SECOND = 1000;

/**
 * The projects and repositories PO Box writes tickets for, each with a way to change it or remove
 * it, and a way to add one. Only a person the server lists as an editor gets here (see
 * `productEditorGuard`); what a change has to satisfy is the server's to decide.
 */
@Component({
  selector: 'pob-catalog-page',
  imports: [
    Banner,
    Button,
    DatePipe,
    PageSize,
    Pagination,
    RouterLink,
    CatalogEntryItem,
    CatalogRemoveDialog,
  ],
  templateUrl: './catalog-page.html',
  styleUrl: './catalog-page.scss',
})
export class CatalogPage {
  private readonly editing = inject(CatalogEditing);
  private readonly products = inject(ProductService);
  private readonly router = inject(Router);
  protected readonly catalog = inject(CatalogService);

  /** The page of the record of changes and its size, as the URL holds them (`?page=2&page_size=50`). */
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap, { requireSync: true });
  protected readonly changesPage = computed(() =>
    requestedChangesPage(this.query().get(PAGE_QUERY_PARAM) ?? undefined),
  );
  protected readonly changesPageSize = computed(() =>
    requestedChangesPageSize(this.query().get(PAGE_SIZE_QUERY_PARAM) ?? undefined),
  );
  protected readonly pageSizes = CHANGES_PAGE_SIZES;
  protected readonly paginationLabels = CHANGES_PAGINATION_LABELS;

  private readonly version = signal(0);

  protected readonly entries = rxResource({
    params: () => this.version(),
    stream: () => this.catalog.list(),
  });

  /** One page of who changed what, newest first; read again after each removal. */
  protected readonly changes = rxResource({
    params: () => ({
      version: this.version(),
      page: this.changesPage(),
      pageSize: this.changesPageSize(),
    }),
    stream: ({ params }) => this.catalog.changes(params.page, params.pageSize),
  });

  /** The entries split into projects and repositories, each in the order the server gave. */
  protected readonly groups = computed(() =>
    this.products.group(this.entries.hasValue() ? this.entries.value() : []),
  );

  /** What the person asked to remove and has not yet confirmed. */
  protected readonly removing = signal<StoredCatalogEntry | null>(null);
  protected readonly removeError = signal<string | null>(null);

  protected readonly project = PROJECT_KIND;
  protected readonly repository = PRODUCT_KIND;

  constructor() {
    // A message about a change is for the page it brings the person back to, once.
    inject(DestroyRef).onDestroy(() => {
      this.catalog.notice.set(null);
    });
  }

  protected showPage(page: number): void {
    void this.router.navigate([], {
      queryParams: changesPagingQuery(page, this.changesPageSize()),
      queryParamsHandling: 'merge',
    });
  }

  /** A new size starts again from the first page, which the new size may not even reach. */
  protected showPageSize(pageSize: number): void {
    void this.router.navigate([], {
      queryParams: changesPagingQuery(1, pageSize),
      queryParamsHandling: 'merge',
    });
  }

  protected describe(change: ProductChange): string {
    return this.editing.describeChange(change);
  }

  /** A change's time as a date, which the server keeps in seconds since 1970. */
  protected whenOf(change: ProductChange): Date {
    return new Date(change.at * MILLISECONDS_PER_SECOND);
  }

  protected async confirmRemove(): Promise<void> {
    const entry = this.removing();
    if (entry === null) {
      return;
    }
    this.removing.set(null);
    // What was said about the last change is not about this one.
    this.catalog.notice.set(null);
    this.removeError.set(await this.editing.remove(entry));
    this.version.update((version) => version + 1);
  }
}
