import { DatePipe } from '@angular/common';
import { Component, ElementRef, inject, linkedSignal, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Banner, Button, PageSize, Pagination, Select, TextField } from '@health-ri/ui';
import { FIRST_PAGE, type ListPaging, PAGINATION_LABELS, PAGE_SIZES } from '../../core/list-paging';
import { FlashMessage } from '../../shared/flash-message/flash-message';
import { TargetClassPills } from '../../shared/target-class-pills/target-class-pills';
import { SCHEMA_SORT_OPTIONS, type SchemaSortOption, schemaSortFromKey } from './schema-list-sort';
import { SchemaPermissions } from '../schema-permissions';
import { SchemaListService } from './schema-list.service';

/**
 * The schemas, one page at a time. The service does the work (the server narrows, orders and
 * pages); this component turns a change into a navigation and lays the page out.
 */
@Component({
  selector: 'fdp-schema-list',
  imports: [
    RouterLink,
    DatePipe,
    Banner,
    Button,
    FlashMessage,
    PageSize,
    Pagination,
    Select,
    TargetClassPills,
    TextField,
  ],
  templateUrl: './schema-list.html',
  styleUrl: './schema-list.scss',
})
export class SchemaList {
  protected readonly service = inject(SchemaListService);
  protected readonly permissions = inject(SchemaPermissions);
  protected readonly sortOptions = SCHEMA_SORT_OPTIONS;
  protected readonly pageSizes = PAGE_SIZES;
  protected readonly paginationLabels = PAGINATION_LABELS;

  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  private readonly tableRegion = viewChild<ElementRef<HTMLElement>>('table');

  /** What is typed in the search box, until it is submitted. */
  protected readonly textDraft = linkedSignal(() => this.service.text());

  protected onTextInput(event: Event): void {
    this.textDraft.set((event.target as HTMLInputElement).value);
  }

  protected submitText(event: Event): void {
    event.preventDefault();
    this.navigate(this.textDraft(), this.service.sort(), {
      ...this.service.paging(),
      page: FIRST_PAGE,
    });
  }

  protected onSortChange(event: Event): void {
    this.navigate(
      this.service.text(),
      schemaSortFromKey((event.target as HTMLSelectElement).value),
      {
        ...this.service.paging(),
        page: FIRST_PAGE,
      },
    );
  }

  protected onPageChange(page: number): void {
    this.navigate(this.service.text(), this.service.sort(), { ...this.service.paging(), page });
    this.tableRegion()?.nativeElement.scrollIntoView({ block: 'start' });
  }

  protected onPageSizeChange(pageSize: number): void {
    this.navigate(this.service.text(), this.service.sort(), { page: FIRST_PAGE, pageSize });
  }

  private navigate(text: string, sort: SchemaSortOption, paging: ListPaging): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: this.service.queryParams(text, sort, paging),
    });
  }
}
