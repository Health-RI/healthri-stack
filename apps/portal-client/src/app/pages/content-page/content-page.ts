import { Component, computed, inject } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { LocationService } from '../../core/location.service';
import { PageService } from '../../core/page.service';
import { SiteService } from '../../core/site.service';
import { LandingPage } from '../landing-page/landing-page';
import { NotFound } from '../not-found/not-found';
import { StandardPage } from '../standard-page/standard-page';
import { ServicePage } from '../service-page/service-page';
import { ServiceOverviewPage } from '../../services/service-overview/service-overview';

const NOT_FOUND = 404;

/** The one routed component: loads what the current location holds and shows it with the layout
 * for its kind. */
@Component({
  selector: 'pt-content-page',
  imports: [LandingPage, StandardPage, ServicePage, ServiceOverviewPage, NotFound],
  templateUrl: './content-page.html',
})
export class ContentPage {
  private readonly pages = inject(PageService);
  private readonly sites = inject(SiteService);
  private readonly location = inject(LocationService);

  protected readonly page = computed(() =>
    this.pages.page.error() ? undefined : this.pages.page.value(),
  );
  protected readonly site = computed(() =>
    this.sites.site.error() ? undefined : this.sites.site.value(),
  );
  protected readonly missing = computed(() => {
    const error = this.pages.page.error();
    return error instanceof HttpErrorResponse && error.status === NOT_FOUND;
  });
  protected readonly language = this.location.language;
}
