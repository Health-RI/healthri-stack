import { HttpClient, HttpParams } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { ConfigService } from './config.service';
import type { Language, Page, ServiceOverview, Site } from './content.model';

/** Reads the portal's content from `portal-server`. Stateless: what is shown for the current
 * location is held by {@link PageService} and {@link SiteService}. */
@Service()
export class ContentService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  site(lang: Language): Observable<Site> {
    return this.http.get<Site>(`${this.config.apiBaseUrl}/api/site/${lang}`);
  }

  page(lang: Language, path: string): Observable<Page> {
    const params = new HttpParams().set('lang', lang).set('path', path);
    return this.http.get<Page>(`${this.config.apiBaseUrl}/api/pages`, { params });
  }

  notFound(lang: Language): Observable<Page> {
    return this.http.get<Page>(`${this.config.apiBaseUrl}/api/not-found/${lang}`);
  }

  serviceOverview(lang: Language): Observable<ServiceOverview> {
    return this.http.get<ServiceOverview>(`${this.config.apiBaseUrl}/api/services/${lang}`);
  }
}
