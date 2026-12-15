import { HttpClient } from '@angular/common/http';
import { Service, inject, signal } from '@angular/core';
import { tap, type Observable } from 'rxjs';
import type { CatalogEntry, ProductChange } from './catalog.model';
import { ConfigService } from './config.service';

/**
 * The calls behind the edit screen: every product and project with all its settings, and adding,
 * replacing and removing one (`/api/catalog`). Only a person the server lists as an editor may make
 * them; anyone else is answered `403`.
 */
@Service()
export class CatalogService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  /**
   * What the last change did, in a sentence, for the list page to show once it is back on it. The
   * page that shows it clears it when the person leaves.
   */
  readonly notice = signal<string | null>(null);

  /** Every project, then every product, as the server holds them. */
  list(): Observable<CatalogEntry[]> {
    return this.http.get<CatalogEntry[]>(this.url());
  }

  /** The latest changes, newest first: who changed which entry, and when (never what it held). */
  changes(): Observable<ProductChange[]> {
    return this.http.get<ProductChange[]>(`${this.url()}/changes`);
  }

  add(entry: CatalogEntry): Observable<CatalogEntry> {
    return this.http
      .post<CatalogEntry>(this.url(), entry)
      .pipe(tap((saved) => this.notice.set(`Added ${saved.name}.`)));
  }

  /** Replaces the entry that has `id` now; the new entry may carry another id. */
  replace(id: string, entry: CatalogEntry): Observable<CatalogEntry> {
    return this.http
      .put<CatalogEntry>(this.url(id), entry)
      .pipe(tap((saved) => this.notice.set(`Saved ${saved.name}.`)));
  }

  /** The server answers with no body, so there is nothing to read from what comes back. */
  remove(entry: CatalogEntry): Observable<unknown> {
    return this.http
      .delete(this.url(entry.id))
      .pipe(tap(() => this.notice.set(`Removed ${entry.name}.`)));
  }

  private url(id?: string): string {
    const base = `${this.config.apiBaseUrl}/api/catalog`;
    return id === undefined ? base : `${base}/${encodeURIComponent(id)}`;
  }
}
