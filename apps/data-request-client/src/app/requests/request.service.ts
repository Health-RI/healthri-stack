import { HttpClient, HttpParams } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { ConfigService } from '../core/config.service';
import type { DatasetSummary, Request, RequestSummary } from '../core/request.model';
import type { SectionContent, SectionId } from './section.model';

/** The HTTP calls to `data-request-server`'s request endpoints, and nothing else. */
@Service()
export class RequestService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  private url(path: string): string {
    return `${this.config.apiBaseUrl}/api/requests${path}`;
  }

  /** Starts a request for a dataset; the server checks it with the catalog and names it from there. */
  create(datasetIdentifier: string): Observable<Request> {
    return this.http.post<Request>(this.url(''), { dataset_identifier: datasetIdentifier });
  }

  /** What the catalog says about a dataset, or an error if it doesn't know it. */
  resolveDataset(iri: string): Observable<DatasetSummary> {
    return this.http.get<DatasetSummary>(`${this.config.apiBaseUrl}/api/datasets/resolve`, {
      params: new HttpParams().set('iri', iri),
    });
  }

  /** The requests the signed-in person made. */
  list(): Observable<RequestSummary[]> {
    return this.http.get<RequestSummary[]>(this.url(''));
  }

  /** The requests assigned to the signed-in person as provider. */
  listAssigned(): Observable<RequestSummary[]> {
    return this.http.get<RequestSummary[]>(`${this.config.apiBaseUrl}/api/assigned-requests`);
  }

  get(id: string): Observable<Request> {
    return this.http.get<Request>(this.url(`/${id}`));
  }

  /** Replaces one section's content; the server answers with the whole request. */
  saveSection<S extends SectionId>(
    id: string,
    section: S,
    content: SectionContent[S],
  ): Observable<Request> {
    return this.http.put<Request>(this.url(`/${id}/${section}`), content);
  }

  submit(id: string): Observable<Request> {
    return this.http.post<Request>(this.url(`/${id}/submit`), null);
  }
}
