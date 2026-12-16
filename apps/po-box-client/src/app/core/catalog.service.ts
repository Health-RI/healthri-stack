import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Service, inject, signal } from '@angular/core';
import { tap, type Observable } from 'rxjs';
import type { CatalogEntry, ProductChange, StoredCatalogEntry } from './catalog.model';
import { ConfigService } from './config.service';

/** The header that names the version a change starts from. */
const IF_MATCH_HEADER = 'If-Match';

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

  /** Every project, then every product, as the server holds them, each with its revision. */
  list(): Observable<StoredCatalogEntry[]> {
    return this.http.get<StoredCatalogEntry[]>(this.url());
  }

  /** The latest changes, newest first: who changed which entry, and when (never what it held). */
  changes(): Observable<ProductChange[]> {
    return this.http.get<ProductChange[]>(`${this.url()}/changes`);
  }

  add(entry: CatalogEntry): Observable<StoredCatalogEntry> {
    return this.http
      .post<StoredCatalogEntry>(this.url(), entry)
      .pipe(tap((saved) => this.notice.set(`Added ${saved.name}.`)));
  }

  /**
   * Replaces the entry that has `id` now; the new entry may carry another id. `revision` is that of
   * the copy the change was made from: the server refuses it (`409`) when the entry has changed
   * since.
   */
  replace(id: string, revision: string, entry: CatalogEntry): Observable<StoredCatalogEntry> {
    return this.http
      .put<StoredCatalogEntry>(this.url(id), entry, { headers: this.startingFrom(revision) })
      .pipe(tap((saved) => this.notice.set(`Saved ${saved.name}.`)));
  }

  /** The server answers with no body, so there is nothing to read from what comes back. */
  remove(entry: StoredCatalogEntry): Observable<unknown> {
    return this.http
      .delete(this.url(entry.id), { headers: this.startingFrom(entry.revision) })
      .pipe(tap(() => this.notice.set(`Removed ${entry.name}.`)));
  }

  /** Says which version of the entry a change starts from (`If-Match`). */
  private startingFrom(revision: string): HttpHeaders {
    return new HttpHeaders({ [IF_MATCH_HEADER]: revision });
  }

  private url(id?: string): string {
    const base = `${this.config.apiBaseUrl}/api/catalog`;
    return id === undefined ? base : `${base}/${encodeURIComponent(id)}`;
  }
}
