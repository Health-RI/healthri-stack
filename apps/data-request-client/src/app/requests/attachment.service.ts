import { DOCUMENT } from '@angular/common';
import { HttpClient, HttpEventType, HttpHeaders } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import { filter, map, tap, type Observable } from 'rxjs';
import { ConfigService } from '../core/config.service';
import type { AttachmentKind, Request } from '../core/request.model';
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MEDIA_TYPES,
  type UploadUpdate,
} from './attachment.model';

const TOO_LARGE = 'That file is too large (25 MB at most).';
const WRONG_TYPE = 'That kind of file is not accepted. Use PDF, Word, OpenDocument or plain text.';
const EMPTY = 'That file is empty.';
const PERCENT = 100;

/** Attaching documents to a request: the checks before sending, the transfers, and saving a download. */
@Service()
export class AttachmentService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);
  private readonly document = inject(DOCUMENT);

  private url(id: string, kind: AttachmentKind): string {
    return `${this.config.apiBaseUrl}/api/requests/${id}/attachments/${kind}`;
  }

  /** Why `file` shouldn't be sent, or `null` if it may be. The server checks again. */
  problemWith(file: File): string | null {
    if (file.size === 0) {
      return EMPTY;
    }
    if (file.size > ATTACHMENT_MAX_BYTES) {
      return TOO_LARGE;
    }
    return ATTACHMENT_MEDIA_TYPES.includes(file.type) ? null : WRONG_TYPE;
  }

  /**
   * The name as it goes in a header: anything outside printable ASCII becomes `_`, since a browser
   * refuses to send a header with other characters. The server makes it safe again on its side.
   */
  headerSafeName(name: string): string {
    return [...name].map((c) => (c >= ' ' && c <= '~' ? c : '_')).join('');
  }

  upload(id: string, kind: AttachmentKind, file: File): Observable<UploadUpdate> {
    const headers = new HttpHeaders({
      'Content-Type': file.type,
      'X-File-Name': this.headerSafeName(file.name),
    });
    return this.http
      .put<Request>(this.url(id, kind), file, { headers, reportProgress: true, observe: 'events' })
      .pipe(
        map((event): UploadUpdate | null => {
          if (event.type === HttpEventType.UploadProgress) {
            return {
              kind: 'progress',
              percent: event.total ? Math.round((event.loaded / event.total) * PERCENT) : 0,
            };
          }
          return event.type === HttpEventType.Response && event.body
            ? { kind: 'done', request: event.body }
            : null;
        }),
        filter((update): update is UploadUpdate => update !== null),
      );
  }

  remove(id: string, kind: AttachmentKind): Observable<Request> {
    return this.http.delete<Request>(this.url(id, kind));
  }

  /** Fetches the file with the person's own token and saves it, since a plain link carries none. */
  download(id: string, kind: AttachmentKind, fileName: string): Observable<Blob> {
    return this.http
      .get(this.url(id, kind), { responseType: 'blob' })
      .pipe(tap((content) => this.save(content, fileName)));
  }

  private save(content: Blob, fileName: string): void {
    const address = URL.createObjectURL(content);
    const link = this.document.createElement('a');
    link.href = address;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(address);
  }
}
