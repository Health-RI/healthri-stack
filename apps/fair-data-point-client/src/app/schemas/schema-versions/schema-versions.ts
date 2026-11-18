import type { HttpErrorResponse } from '@angular/common/http';
import { DatePipe } from '@angular/common';
import { Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { Banner, Button, Pagination, TextField } from '@health-ri/ui';
import { of } from 'rxjs';
import { isApiErrorBody } from '../../core/api-error.model';
import {
  PAGINATION_LABELS,
  fetchPageOrLast,
  pagingQueryParams,
  requestedPage,
  requestedPageSize,
} from '../../core/list-paging';
import { routerQuery } from '../../core/router-query';
import { GraphDiffView } from '../../shared/graph-diff-view/graph-diff-view';
import { TargetClassPills } from '../../shared/target-class-pills/target-class-pills';
import type { ReleaseRequest, VersionPage } from '../schema-version.model';
import { SchemaPermissions } from '../schema-permissions';
import { SchemaService } from '../schema.service';

@Component({
  selector: 'fdp-schema-versions',
  imports: [
    RouterLink,
    DatePipe,
    Banner,
    TargetClassPills,
    GraphDiffView,
    Button,
    Pagination,
    TextField,
  ],
  templateUrl: './schema-versions.html',
  styleUrl: './schema-versions.scss',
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
   * The open draft, for the release section. Only asked for someone who may change schemas, the
   * only person that section is shown to: for anyone else (a visitor most of all) the draft
   * endpoint answers 401 or 403, and a 401 would be taken for a session that has ended.
   */
  protected readonly existingDraft = rxResource({
    params: () => (this.permissions.canChange() ? { schemaId: this.schemaId() } : undefined),
    stream: ({ params }) => this.schemaService.getDraft(params.schemaId),
  });

  // Only fetched once `existingDraft` has settled to an actual open draft — the endpoint itself
  // 404s without one, and there'd be nothing to release anyway. This also defers the fetch while
  // `existingDraft` is still loading (`value()` is `undefined`) rather than firing (and likely
  // 404ing) before the draft's own presence is even known.
  protected readonly compatibility = rxResource({
    params: () => {
      const draft = this.existingDraft.value();
      return draft === undefined || draft === null ? null : { schemaId: this.schemaId() };
    },
    stream: ({ params }) =>
      params === null ? of(null) : this.schemaService.getCompatibility(params.schemaId),
  });

  protected readonly newVersion = signal('');
  protected readonly isReleasing = signal(false);
  protected readonly releaseError = signal<string | null>(null);

  protected readonly releasedMessage = signal<string | null>(null);

  protected onNewVersionInput(event: Event): void {
    this.newVersion.set((event.target as HTMLInputElement).value);
  }

  protected release(): void {
    this.releaseError.set(null);
    this.releasedMessage.set(null);

    const version = this.newVersion().trim();
    if (version.length === 0) {
      this.releaseError.set('Enter a version number before releasing.');
      return;
    }

    const request: ReleaseRequest = { version };
    this.isReleasing.set(true);
    this.schemaService.releaseVersion(this.schemaId(), request).subscribe({
      next: () => {
        this.isReleasing.set(false);
        this.releasedMessage.set(`Version ${version} is released.`);
        this.newVersion.set('');
        this.versions.reload();
        this.existingDraft.reload();
      },
      error: (error: HttpErrorResponse) => {
        this.isReleasing.set(false);
        // Same plain `AppError` shape as schema/draft creation — a bad semver string, or a
        // version not greater than the current latest.
        this.releaseError.set(
          isApiErrorBody(error.error) ? error.error.error : 'Unable to release this version.',
        );
      },
    });
  }
}
