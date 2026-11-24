import { DatePipe } from '@angular/common';
import { Component, ElementRef, inject, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Banner, Button, PageSize, Pagination, Select, TextField } from '@health-ri/ui';
import { FIRST_PAGE, type ListPaging, PAGINATION_LABELS, PAGE_SIZES } from '../../core/list-paging';
import { type Breadcrumb, Breadcrumbs } from '../../shared/breadcrumbs/breadcrumbs';
import {
  ACTION_LABELS,
  RECORD_KIND_LABELS,
  fieldLabel,
  isAuditAction,
  isRecordKind,
} from './audit-log-labels';
import type { AuditAction, RecordKind } from './audit-log.model';
import {
  AUDIT_ACTION_QUERY_PARAM,
  AUDIT_FROM_QUERY_PARAM,
  AUDIT_KIND_QUERY_PARAM,
  AUDIT_PERSON_QUERY_PARAM,
  AUDIT_TO_QUERY_PARAM,
  type AuditLogFilters,
  AuditLogService,
  EMPTY_FILTERS,
} from './audit-log.service';

/**
 * Who changed what, and when: the audit log for admins, one page at a time. The service does the
 * work (the server filters and pages); this component turns a change into a navigation and lays
 * the page out.
 */
@Component({
  selector: 'fdp-audit-log',
  imports: [
    DatePipe,
    RouterLink,
    Banner,
    Breadcrumbs,
    Button,
    PageSize,
    Pagination,
    Select,
    TextField,
  ],
  templateUrl: './audit-log.html',
  styleUrl: './audit-log.scss',
})
export class AuditLog {
  protected readonly service = inject(AuditLogService);
  protected readonly actionLabels = ACTION_LABELS;
  protected readonly kindLabels = RECORD_KIND_LABELS;
  protected readonly actions = Object.keys(ACTION_LABELS) as AuditAction[];
  protected readonly kinds = Object.keys(RECORD_KIND_LABELS) as RecordKind[];
  protected readonly fieldLabel = fieldLabel;
  protected readonly pageSizes = PAGE_SIZES;
  protected readonly paginationLabels = PAGINATION_LABELS;
  /** The form's field names, which are also the URL's query parameters. */
  protected readonly field = {
    person: AUDIT_PERSON_QUERY_PARAM,
    action: AUDIT_ACTION_QUERY_PARAM,
    kind: AUDIT_KIND_QUERY_PARAM,
    from: AUDIT_FROM_QUERY_PARAM,
    to: AUDIT_TO_QUERY_PARAM,
  } as const;
  protected readonly breadcrumbs: readonly Breadcrumb[] = [
    { label: 'Home', link: ['/'] },
    { label: 'Audit log' },
  ];

  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly tableRegion = viewChild<ElementRef<HTMLElement>>('table');

  protected applyFilters(event: SubmitEvent): void {
    event.preventDefault();
    const form = new FormData(event.target as HTMLFormElement);
    const text = (name: string): string => {
      const value = form.get(name);
      return typeof value === 'string' ? value : '';
    };
    const action = text(this.field.action);
    const kind = text(this.field.kind);
    this.navigate(
      {
        person: text(this.field.person),
        action: isAuditAction(action) ? action : '',
        kind: isRecordKind(kind) ? kind : '',
        from: text(this.field.from),
        to: text(this.field.to),
      },
      { ...this.service.paging(), page: FIRST_PAGE },
    );
  }

  protected clearFilters(): void {
    this.navigate(EMPTY_FILTERS, { ...this.service.paging(), page: FIRST_PAGE });
  }

  protected onPageChange(page: number): void {
    this.navigate(this.service.filters(), { ...this.service.paging(), page });
    this.tableRegion()?.nativeElement.scrollIntoView({ block: 'start' });
  }

  protected onPageSizeChange(pageSize: number): void {
    this.navigate(this.service.filters(), { page: FIRST_PAGE, pageSize });
  }

  private navigate(filters: AuditLogFilters, paging: ListPaging): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: this.service.queryParams(filters, paging),
    });
  }
}
