import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { CatalogEntry, StoredCatalogEntry } from './catalog.model';
import { CatalogService } from './catalog.service';
import { ConfigService } from './config.service';

const entry: CatalogEntry = {
  id: 'tool',
  name: 'Tool',
  summary: 'A tool.',
  description: 'It does things.',
  kind: 'product',
  jira_projects: [{ project_key: 'IMG' }],
  repositories: [
    {
      id: null,
      name: null,
      description: null,
      repo: 'Health-RI/tool',
      paths: ['README.md'],
      source_digest: false,
      read: true,
    },
  ],
};

const stored: StoredCatalogEntry = { ...entry, revision: 'rev-1' };

describe('CatalogService', () => {
  let http: HttpTestingController;
  let service: CatalogService;
  let catalog: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(CatalogService);
    catalog = `${TestBed.inject(ConfigService).apiBaseUrl}/api/catalog`;
  });

  afterEach(() => {
    http.verify();
  });

  it('asks the API for every entry with all its settings', () => {
    let received: CatalogEntry[] | undefined;

    service.list().subscribe((list) => {
      received = list;
    });
    const request = http.expectOne(catalog);
    expect(request.request.method).toBe('GET');
    request.flush([entry]);

    expect(received).toEqual([entry]);
  });

  it('asks the API for the latest changes under the catalog, newest first as it answers', () => {
    let received: unknown;

    service.changes().subscribe((list) => {
      received = list;
    });
    const request = http.expectOne(`${catalog}/changes`);
    expect(request.request.method).toBe('GET');
    request.flush([{ product_id: 'tool' }]);

    expect(received).toEqual([{ product_id: 'tool' }]);
  });

  it('posts a new entry and says it was added', () => {
    service.add(entry).subscribe();

    const request = http.expectOne(catalog);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual(entry);
    request.flush(entry);

    expect(service.notice()).toBe('Added Tool.');
  });

  it('puts a changed entry under the id it has now, even when the id has a character an address needs escaped', () => {
    service.replace('a b', 'rev-1', { ...entry, id: 'ab' }).subscribe();

    const request = http.expectOne(`${catalog}/a%20b`);
    expect(request.request.method).toBe('PUT');
    request.flush(stored);

    expect(service.notice()).toBe('Saved Tool.');
  });

  it('says which version a replacement starts from, so a stale one can be refused', () => {
    service.replace('tool', 'rev-1', entry).subscribe();

    const request = http.expectOne(`${catalog}/tool`);
    expect(request.request.headers.get('If-Match')).toBe('rev-1');
    request.flush(stored);
  });

  it('deletes an entry from the version it was read as, and says it was removed', () => {
    service.remove(stored).subscribe();

    const request = http.expectOne(`${catalog}/tool`);
    expect(request.request.method).toBe('DELETE');
    expect(request.request.headers.get('If-Match')).toBe('rev-1');
    request.flush(null);

    expect(service.notice()).toBe('Removed Tool.');
  });

  it('says nothing was done when the server refuses', () => {
    let failed = false;

    service.add(entry).subscribe({
      error: () => {
        failed = true;
      },
    });
    http.expectOne(catalog).flush({ error: 'no' }, { status: 403, statusText: 'Forbidden' });

    expect(failed).toBe(true);
    expect(service.notice()).toBeNull();
  });
});
