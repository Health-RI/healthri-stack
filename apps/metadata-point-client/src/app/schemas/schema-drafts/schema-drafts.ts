import { DatePipe } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { Banner, Pagination } from '@health-ri/ui';
import {
  PAGINATION_LABELS,
  fetchPageOrLast,
  pagingQueryParams,
  requestedPage,
  requestedPageSize,
} from '../../core/list-paging';
import { routerQuery } from '../../core/router-query';
import { type Breadcrumb, Breadcrumbs } from '../../shared/breadcrumbs/breadcrumbs';
import { FlashMessage } from '../../shared/flash-message/flash-message';
import type { DraftPage } from '../schema-draft.model';
import { SchemaService } from '../schema.service';

/**
 * The schemas with an open draft, for the people who may change schemas: the way back to work in
 * progress. A schema that has never been released is in no other list, so without this a draft
 * is lost the moment its page is closed.
 */
@Component({
  selector: 'mdp-schema-drafts',
  imports: [RouterLink, DatePipe, Banner, Breadcrumbs, FlashMessage, Pagination],
  templateUrl: './schema-drafts.html',
})
export class SchemaDrafts {
  private readonly schemaService = inject(SchemaService);
  private readonly router = inject(Router);
  private readonly query = routerQuery(this.router);

  protected readonly breadcrumbs: readonly Breadcrumb[] = [
    { label: 'Schemas', link: ['/schemas'] },
    { label: 'Drafts' },
  ];

  protected readonly paginationLabels = PAGINATION_LABELS;
  protected readonly pageSize = computed(() => requestedPageSize(this.query()));

  /** One page of the drafts; a page past the end shows the last. */
  protected readonly drafts = rxResource({
    params: () => ({ page: requestedPage(this.query()), pageSize: this.pageSize() }),
    stream: ({ params }) =>
      fetchPageOrLast<DraftPage>(
        (page) => this.schemaService.listDrafts({ page, pageSize: params.pageSize }),
        params.page,
        params.pageSize,
      ),
  });

  protected onPageChange(page: number): void {
    void this.router.navigate([], {
      queryParams: pagingQueryParams({ page, pageSize: this.pageSize() }),
      queryParamsHandling: 'merge',
    });
  }
}
