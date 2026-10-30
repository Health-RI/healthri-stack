import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ConfigService } from '../../core/config.service';
import { AttachmentList } from './attachment-list';

describe('AttachmentList', () => {
  let http: HttpTestingController;
  let api: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    api = `${TestBed.inject(ConfigService).apiBaseUrl}/api/requests`;
  });

  afterEach(() => {
    http.verify();
  });

  function open() {
    const fixture = TestBed.createComponent(AttachmentList);
    fixture.componentRef.setInput('requestId', 'r1');
    fixture.componentRef.setInput('attachments', [
      { kind: 'dmp', file_name: 'plan.pdf' },
      { kind: 'approvals', file_name: 'approval.pdf' },
    ]);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  it('lists each document by its name, with the kind in words', () => {
    const { root } = open();
    const items = Array.from(root.querySelectorAll('li')).map((item) => item.textContent ?? '');
    expect(items[0]).toContain('Data management plan');
    expect(items[0]).toContain('plan.pdf');
    expect(items[1]).toContain('Approvals and statements');
  });

  it('downloads the one whose button is pressed', () => {
    const { root } = open();
    (root.querySelectorAll('button')[1] as HTMLButtonElement).click();
    const request = http.expectOne(`${api}/r1/attachments/approvals`);
    expect(request.request.method).toBe('GET');
    request.error(new ProgressEvent('error'));
  });

  it('says so when a download fails', () => {
    const { fixture, root } = open();
    (root.querySelectorAll('button')[0] as HTMLButtonElement).click();
    http
      .expectOne(`${api}/r1/attachments/dmp`)
      .flush(new Blob(['{}']), { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();
    expect(root.querySelector('ui-banner')?.textContent).toContain('Unable to download');
  });
});
