import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { ConfigService } from '../../core/config.service';
import { RdfMediaType } from '../../core/rdf-media-type';
import type {
  DiscardResult,
  ImportOutline,
  ImportPlan,
  ImportRequest,
  ImportResult,
} from './resource-import.model';

/** The requests of a file import, and nothing else: what to do with the answers is the service's. */
@Service()
export class ResourceImportApi {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  private get base(): string {
    return `${this.config.apiBaseUrl}/api/resources/import`;
  }

  /** Counts the records `turtle` holds, without checking or saving any. */
  outline(turtle: string): Observable<ImportOutline> {
    return this.http.post<ImportOutline>(`${this.base}/outline`, turtle, {
      headers: { 'Content-Type': RdfMediaType.turtle },
    });
  }

  /** Reads `turtle` and says which records it holds and whether each would be accepted. Saves nothing. */
  preview(turtle: string): Observable<ImportPlan> {
    return this.http.post<ImportPlan>(`${this.base}/preview`, turtle, {
      headers: { 'Content-Type': RdfMediaType.turtle },
    });
  }

  /** Saves the records `request` chooses from the file; each one succeeds or fails on its own. */
  import(request: ImportRequest): Observable<ImportResult> {
    return this.http.post<ImportResult>(this.base, request);
  }

  /** Removes what the import `batchId` created and nobody has edited since. */
  discard(batchId: string): Observable<DiscardResult> {
    return this.http.delete<DiscardResult>(`${this.base}/${batchId}`);
  }
}
