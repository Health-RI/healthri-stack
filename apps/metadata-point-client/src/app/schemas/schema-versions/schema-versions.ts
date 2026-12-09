import { DatePipe } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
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
import { FlashMessage } from '../../shared/flash-message/flash-message';
import { TargetClassPills } from '../../shared/target-class-pills/target-class-pills';
import type { VersionPage } from '../schema-version.model';
import { SchemaPermissions } from '../schema-permissions';
import { SchemaService } from '../schema.service';

@Component({
  selector: 'mdp-schema-versions',
  imports: [RouterLink, DatePipe, Banner, FlashMessage, TargetClassPills, Pagination],
  templateUrl: './schema-versions.html',
})
export class SchemaVersions {
  // Bound from the `:schemaId` route param via `withComponentInputBinding()`.
  readonly schemaId = input.required<string>();

  protected readonly permissions = inject(SchemaPermissions);
  private readonly schemaService = inject(SchemaService);

  private readonly router = inject(Router);
  private readonly query = routerQuery(this.router);

  protected readonly paginationLabels = PAGINATION_LABELS;
  protected readonly pageSize = computed(() => requestedPageSize(this.query()));

  /** One page of the versions, newest first; a page past the end shows the last. */
  protected readonly versions = rxResource({
    params: () => ({
      schemaId: this.schemaId(),
      page: requestedPage(this.query()),
      pageSize: this.pageSize(),
    }),
    stream: ({ params }) =>
      fetchPageOrLast<VersionPage>(
        (page) =>
          this.schemaService.listVersions(params.schemaId, { page, pageSize: params.pageSize }),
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

  /**
   * The open draft, for the pointer to it. Only asked for someone who may change schemas, the
   * only person that section is shown to: for anyone else (a visitor most of all) the draft
   * endpoint answers 401 or 403, and a 401 would be taken for a session that has ended.
   */
  protected readonly existingDraft = rxResource({
    params: () => (this.permissions.canChange() ? { schemaId: this.schemaId() } : undefined),
    stream: ({ params }) => this.schemaService.getDraftSummary(params.schemaId),
  });
}
