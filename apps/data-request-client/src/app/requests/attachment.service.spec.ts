import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ConfigService } from '../core/config.service';
import type { UploadUpdate } from './attachment.model';
import { AttachmentService } from './attachment.service';
import { aRequest } from './request.fixture';

const pdf = (size = 10, name = 'plan.pdf', type = 'application/pdf') =>
  new File([new Uint8Array(size)], name, { type });

describe('AttachmentService', () => {
  let service: AttachmentService;
  let http: HttpTestingController;
  let api: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(AttachmentService);
    http = TestBed.inject(HttpTestingController);
    api = `${TestBed.inject(ConfigService).apiBaseUrl}/api/requests`;
  });

  afterEach(() => {
    http.verify();
  });

  describe('problemWith', () => {
    it('accepts a document of an accepted kind within the size limit', () => {
      expect(service.problemWith(pdf())).toBeNull();
      expect(service.problemWith(pdf(10, 'a.txt', 'text/plain'))).toBeNull();
    });

    it('refuses an empty file, an oversized one, and one of another kind', () => {
      expect(service.problemWith(pdf(0))).toContain('empty');
      expect(service.problemWith(pdf(25 * 1024 * 1024 + 1))).toContain('too large');
      expect(service.problemWith(pdf(10, 'a.html', 'text/html'))).toContain('not accepted');
      expect(service.problemWith(pdf(10, 'a.bin', ''))).toContain('not accepted');
    });
  });

  it('turns anything a header cannot carry into an underscore', () => {
    expect(service.headerSafeName('plan v2.pdf')).toBe('plan v2.pdf');
    expect(service.headerSafeName('résumé 日本.pdf')).toBe('r_sum_ __.pdf');
  });

  describe('upload', () => {
    it('puts the file itself to the kind’s endpoint with its type and a header-safe name', () => {
      const file = pdf(10, 'résumé.pdf');
      service.upload('r1', 'dmp', file).subscribe();

      const request = http.expectOne(`${api}/r1/attachments/dmp`);
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toBe(file);
      expect(request.request.headers.get('Content-Type')).toBe('application/pdf');
      expect(request.request.headers.get('X-File-Name')).toBe('r_sum_.pdf');
      request.flush(aRequest());
    });

    it('reports progress as a percentage, then the updated request when it is done', () => {
      const updates: UploadUpdate[] = [];
      service.upload('r1', 'dmp', pdf()).subscribe((update) => updates.push(update));

      const request = http.expectOne(`${api}/r1/attachments/dmp`);
      request.event({ type: 1, loaded: 25, total: 100 });
      request.event({ type: 1, loaded: 100, total: 100 });
      const updated = aRequest({ attachments: [{ kind: 'dmp', file_name: 'plan.pdf' }] });
      request.flush(updated);

      expect(updates).toEqual([
        { kind: 'progress', percent: 25 },
        { kind: 'progress', percent: 100 },
        { kind: 'done', request: updated },
      ]);
    });
  });

  it('removes an attachment with a delete to the kind’s endpoint', () => {
    service.remove('r1', 'approvals').subscribe();
    const request = http.expectOne(`${api}/r1/attachments/approvals`);
    expect(request.request.method).toBe('DELETE');
    request.flush(aRequest());
  });

  describe('download', () => {
    it('fetches the file as a blob and saves it under its own name', () => {
      const created: string[] = [];
      const revoked: string[] = [];
      Object.assign(URL, {
        createObjectURL: (blob: Blob) => {
          created.push(String(blob.size));
          return 'blob:test';
        },
        revokeObjectURL: (address: string) => revoked.push(address),
      });
      const click = jest
        .spyOn(HTMLAnchorElement.prototype, 'click')
        .mockImplementation(() => undefined);
      let saved: { href: string; download: string } | undefined;
      click.mockImplementation(function (this: HTMLAnchorElement) {
        saved = { href: this.href, download: this.download };
      });

      service.download('r1', 'dmp', 'plan.pdf').subscribe();
      const request = http.expectOne(`${api}/r1/attachments/dmp`);
      expect(request.request.responseType).toBe('blob');
      request.flush(new Blob(['hello']));

      expect(saved).toEqual({ href: 'blob:test', download: 'plan.pdf' });
      expect(revoked).toEqual(['blob:test']);
      click.mockRestore();
    });
  });
});
