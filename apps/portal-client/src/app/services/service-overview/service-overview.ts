import { Component, computed, inject, input, signal } from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { Checkbox, TextField } from '@health-ri/ui';
import { AssetUrlPipe } from '../../core/asset-url.pipe';
import { ContentService } from '../../core/content.service';
import type { Page, Site } from '../../core/content.model';
import { Icon } from '../../shared/icon/icon';
import { ServiceCard } from '../service-card/service-card';
import { ServiceFilterService } from '../service-filter.service';

/** The filterable list of services. The filtering rules live in {@link ServiceFilterService};
 * this keeps the selection in the URL (so a filtered list can be linked to) and shows the result. */
@Component({
  selector: 'pt-service-overview-page',
  imports: [Checkbox, TextField, Icon, ServiceCard, AssetUrlPipe],
  templateUrl: './service-overview.html',
  styleUrl: './service-overview.scss',
})
export class ServiceOverviewPage {
  private readonly content = inject(ContentService);
  private readonly filters = inject(ServiceFilterService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly page = input.required<Page>();
  readonly site = input.required<Site>();

  protected readonly overview = rxResource({
    params: () => this.page().lang,
    stream: ({ params }) => this.content.serviceOverview(params),
  });

  private readonly queryParams = toSignal(this.route.queryParams, {
    initialValue: this.route.snapshot.queryParams,
  });
  protected readonly selection = computed(() => this.filters.parse(this.queryParams()));
  protected readonly filtersOpen = signal(false);
  protected readonly searchText = computed(() => this.selection().query);

  private readonly data = computed(() =>
    this.overview.error() ? undefined : this.overview.value(),
  );
  protected readonly matches = computed(() => {
    const data = this.data();
    return data ? this.filters.filter(data.services, this.selection()) : [];
  });
  protected readonly results = computed(() =>
    this.filters.paginate(this.matches(), this.selection().page),
  );
  protected readonly counts = computed(() => {
    const data = this.data();
    return data
      ? this.filters.counts(data.services, data.facets, this.selection())
      : new Map<string, number>();
  });
  protected readonly pages = computed(() =>
    Array.from({ length: this.results().pageCount }, (_, index) => index),
  );
  protected readonly currentPage = computed(() =>
    Math.min(this.selection().page, this.results().pageCount - 1),
  );

  protected isSelected(facet: string, value: string): boolean {
    return this.filters.isSelected(this.selection(), facet, value);
  }

  protected count(facet: string, value: string): number {
    return this.counts().get(`${facet}:${value}`) ?? 0;
  }

  protected toggle(facet: string, value: string): void {
    this.navigate(this.filters.toggle(this.selection(), facet, value));
  }

  protected search(query: string): void {
    this.navigate({ ...this.selection(), query: query.trim(), page: 0 });
  }

  protected goToPage(page: number): void {
    this.navigate({ ...this.selection(), page });
  }

  private navigate(selection: ReturnType<ServiceFilterService['parse']>): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: this.filters.toQueryParams(selection),
    });
  }
}
