import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { ConfigService } from '../../core/config.service';
import { Comments } from './comments';

const THREAD = [
  { id: 'c1', author: 'provider', text: 'Please add the DMP.', created_on: '2026-10-30T14:03:11Z' },
  { id: 'c2', author: null, text: 'Added.', created_on: null },
];

describe('Comments', () => {
  let http: HttpTestingController;
  let url: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    url = `${TestBed.inject(ConfigService).apiBaseUrl}/api/requests/r1/comments`;
  });

  afterEach(() => {
    http.verify();
  });

  async function open(answer: { body: unknown; status?: number }) {
    const fixture = TestBed.createComponent(Comments);
    fixture.componentRef.setInput('requestId', 'r1');
    fixture.detectChanges();
    http.expectOne(url).flush(answer.body, { status: answer.status ?? 200, statusText: 'x' });
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  const root = (fixture: ComponentFixture<Comments>) => fixture.nativeElement as HTMLElement;
  const send = (fixture: ComponentFixture<Comments>) =>
    Array.from(root(fixture).querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'Send',
    ) as HTMLButtonElement;

  function write(fixture: ComponentFixture<Comments>, text: string) {
    const box = root(fixture).querySelector('textarea') as HTMLTextAreaElement;
    box.value = text;
    box.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  it('shows the messages with who wrote them, oldest first, naming an unknown author', async () => {
    const fixture = await open({ body: THREAD });
    const messages = Array.from(root(fixture).querySelectorAll('.comments__message'));
    expect(messages.map((m) => m.querySelector('.comments__text')?.textContent)).toEqual([
      'Please add the DMP.',
      'Added.',
    ]);
    expect(messages[0].textContent).toContain('provider');
    expect(messages[1].textContent).toContain('Unknown');
  });

  it('says so when there is nothing yet', async () => {
    const fixture = await open({ body: [] });
    expect(root(fixture).textContent).toContain('No messages yet.');
  });

  it('says so when the conversation cannot be loaded', async () => {
    const fixture = await open({ body: { error: 'request not found' }, status: 404 });
    expect(root(fixture).querySelector('ui-banner')?.textContent).toContain('request not found');
  });

  it('offers to send only once something is written', async () => {
    const fixture = await open({ body: [] });
    expect(send(fixture).disabled).toBe(true);
    write(fixture, '   ');
    expect(send(fixture).disabled).toBe(true);
    write(fixture, 'Hello');
    expect(send(fixture).disabled).toBe(false);
  });

  it('sends the message, clears the box and shows the conversation again', async () => {
    const fixture = await open({ body: [] });
    write(fixture, 'Hello');
    send(fixture).click();

    const post = http.expectOne(url);
    expect(post.request.method).toBe('POST');
    expect(post.request.body).toEqual({ text: 'Hello' });
    post.flush(
      { id: 'c3', author: 'me', text: 'Hello', created_on: null },
      { status: 201, statusText: 'Created' },
    );
    await Promise.resolve();
    fixture.detectChanges();

    http.expectOne(url).flush([{ id: 'c3', author: 'me', text: 'Hello', created_on: null }]);
    await fixture.whenStable();
    fixture.detectChanges();
    expect((root(fixture).querySelector('textarea') as HTMLTextAreaElement).value).toBe('');
    expect(root(fixture).querySelector('.comments__text')?.textContent).toBe('Hello');
  });

  it('keeps what was written and says so when sending fails', async () => {
    const fixture = await open({ body: [] });
    write(fixture, 'Hello');
    send(fixture).click();
    http
      .expectOne(url)
      .flush({ error: 'the request store is unavailable' }, { status: 502, statusText: 'x' });
    fixture.detectChanges();

    expect(root(fixture).querySelector('ui-banner')?.textContent).toContain('store is unavailable');
    expect((root(fixture).querySelector('textarea') as HTMLTextAreaElement).value).toBe('Hello');
    expect(send(fixture).disabled).toBe(false);
  });
});
