import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { ContextStatus } from './chat.model';
import { ConfigService } from './config.service';
import { CONTEXT_GIVE_UP_MS, CONTEXT_POLL_MS, ContextService } from './context.service';

describe('ContextService', () => {
  let http: HttpTestingController;
  let service: ContextService;
  let base: string;

  const prepareUrl = (id: string) => `${base}/api/products/${id}/context/prepare`;
  const answer = async (id: string, state: ContextStatus['state']) => {
    http.expectOne(prepareUrl(id)).flush({ state });
    // Lets the awaiting code run on the answer.
    await jest.advanceTimersByTimeAsync(0);
  };

  beforeEach(() => {
    jest.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(ContextService);
    base = TestBed.inject(ConfigService).apiBaseUrl;
  });

  afterEach(() => {
    http.verify();
    jest.useRealTimers();
  });

  it('never says the context is being built when the server finds it current', async () => {
    const seen: boolean[] = [];
    const done = service.ensureReady('alpha').then(() => seen.push(service.building()));
    await answer('alpha', 'ready');
    await done;

    expect(seen).toEqual([false]);
    expect(service.building()).toBe(false);
  });

  it('says building while the server builds, asks again, and stops saying it once ready', async () => {
    const done = service.ensureReady('alpha');
    await answer('alpha', 'building');
    expect(service.building()).toBe(true);

    // Nothing is asked again before the wait is over.
    http.expectNone(prepareUrl('alpha'));
    await jest.advanceTimersByTimeAsync(CONTEXT_POLL_MS);
    await answer('alpha', 'building');
    expect(service.building()).toBe(true);

    await jest.advanceTimersByTimeAsync(CONTEXT_POLL_MS);
    await answer('alpha', 'ready');
    await done;

    expect(service.building()).toBe(false);
  });

  it('asks for the product it was given, escaping the id', async () => {
    const done = service.ensureReady('a b/c');
    http.expectOne(`${base}/api/products/a%20b%2Fc/context/prepare`).flush({ state: 'ready' });
    await done;
  });

  it('does not hold the chat back when the request fails: the server waits for the text itself', async () => {
    const done = service.ensureReady('alpha');
    http.expectOne(prepareUrl('alpha')).flush('boom', { status: 500, statusText: 'Server Error' });
    await done;

    expect(service.building()).toBe(false);
  });

  it('hands the flag over to a newer chat, and the older one stops asking', async () => {
    const older = service.ensureReady('alpha');
    await answer('alpha', 'building');
    expect(service.building()).toBe(true);

    // The person moves to another product, whose text is current.
    const newer = service.ensureReady('beta');
    await answer('beta', 'ready');
    await newer;
    expect(service.building()).toBe(false);

    // The older wait ends without asking again or switching the note back on.
    await jest.advanceTimersByTimeAsync(CONTEXT_POLL_MS);
    http.expectNone(prepareUrl('alpha'));
    await older;
    expect(service.building()).toBe(false);
  });

  it('gives up waiting after a while rather than waiting for ever', async () => {
    const done = service.ensureReady('alpha');
    await answer('alpha', 'building');
    for (let waited = 0; waited < CONTEXT_GIVE_UP_MS; waited += CONTEXT_POLL_MS) {
      await jest.advanceTimersByTimeAsync(CONTEXT_POLL_MS);
      http.match(prepareUrl('alpha')).forEach((request) => request.flush({ state: 'building' }));
      await jest.advanceTimersByTimeAsync(0);
    }
    await done;

    expect(service.building()).toBe(false);
  });
});
