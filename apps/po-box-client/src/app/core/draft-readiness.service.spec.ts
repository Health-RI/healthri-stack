import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import type { Draft } from './chat.model';
import { ConfigService } from './config.service';
import { DraftReadinessService } from './draft-readiness.service';

const drafts: Draft[] = [{ id: 'a', ticket_type: 'task', title: 'Move it', fields: [] }];

describe('DraftReadinessService', () => {
  let service: DraftReadinessService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ConfigService, useValue: { apiBaseUrl: 'http://api' } },
      ],
    });
    service = TestBed.inject(DraftReadinessService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
  });

  it("asks the server about every draft at once and gives back each draft's answer", async () => {
    const answer = firstValueFrom(service.check('alpha', drafts));
    const request = http.expectOne('http://api/api/drafts/check');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ product_id: 'alpha', drafts });
    request.flush({ drafts: [{ id: 'a', ready: false, problems: ['Context is empty'] }] });

    expect(await answer).toEqual([{ id: 'a', ready: false, problems: ['Context is empty'] }]);
  });

  it('sends nothing when there are no drafts', async () => {
    expect(await firstValueFrom(service.check('alpha', []))).toEqual([]);
    http.expectNone('http://api/api/drafts/check');
  });

  it('passes a failed check on, so the screen can say it could not tell', async () => {
    const answer = firstValueFrom(service.check('alpha', drafts));
    http
      .expectOne('http://api/api/drafts/check')
      .flush({}, { status: 404, statusText: 'Not Found' });
    await expect(answer).rejects.toBeTruthy();
  });
});
