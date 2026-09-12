import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { SchemaDraftEditor } from './schema-draft-editor';

const schemaId = '11111111-1111-1111-1111-111111111111';
const schemasUrl = `${environment.apiBaseUrl}/api/metadata-schemas`;
const draftUrl = `${schemasUrl}/${schemaId}/draft`;

function setLabel(fixture: { nativeElement: HTMLElement }, value: string): void {
  const input = fixture.nativeElement.querySelector('input[type="text"]') as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

function setShaclDocument(fixture: { nativeElement: HTMLElement }, value: string): void {
  const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
  textarea.value = value;
  textarea.dispatchEvent(new Event('input'));
}

function clickButton(fixture: { nativeElement: HTMLElement }, name: string): void {
  const buttons = Array.from(
    fixture.nativeElement.querySelectorAll('button'),
  ) as HTMLButtonElement[];
  const button = buttons.find((candidate) => candidate.textContent?.trim() === name);
  button?.click();
}

describe('SchemaDraftEditor', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SchemaDraftEditor],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  async function createComponentWithNoDraft(): Promise<{ nativeElement: HTMLElement }> {
    const fixture = TestBed.createComponent(SchemaDraftEditor);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    httpMock.expectOne(draftUrl).flush('not found', { status: 404, statusText: 'Not Found' });
    httpMock.expectOne(schemasUrl).flush([]);
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  async function createComponentWithExistingDraft(): Promise<{ nativeElement: HTMLElement }> {
    const fixture = TestBed.createComponent(SchemaDraftEditor);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    httpMock.expectOne(draftUrl).flush({
      schema_id: schemaId,
      label: 'Existing Draft',
      abstract_schema: false,
      extend_schema_ids: [],
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    });
    httpMock
      .expectOne((request) => request.url === draftUrl)
      .flush('<urn:existing> a <urn:Thing> .');
    httpMock.expectOne(schemasUrl).flush([]);
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('opens a new draft when none exists yet', async () => {
    const fixture = await createComponentWithNoDraft();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Start a new draft');

    setLabel(fixture, 'My Draft');
    setShaclDocument(fixture, '@prefix sh: <http://www.w3.org/ns/shacl#> . [] a sh:NodeShape .');
    fixture.detectChanges();
    clickButton(fixture, 'Open draft');

    const request = httpMock.expectOne(draftUrl);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      label: 'My Draft',
      shacl_document: '@prefix sh: <http://www.w3.org/ns/shacl#> . [] a sh:NodeShape .',
      abstract_schema: false,
      extend_schema_ids: [],
    });
    request.flush(null, { status: 201, statusText: 'Created' });

    // `existingDraft.reload()` (called from the save's `next` callback) re-evaluates the
    // resource through Angular's real microtask-scheduled effect queue, not synchronously within
    // that callback. This app has no zone.js (confirmed: no dependency, no polyfill, and
    // `fakeAsync`/`tick()` fail outright with "zone-testing.js... could not be found"), so
    // `TestBed.tick()` (checked first - it only flushes template/view-rendering effects, not
    // this) and `await fixture.whenStable()` (checked first too - it deadlocks: the reload's new
    // HTTP request registers as a pending task *during* the wait, and whenStable() then also
    // waits on that, which we can only flush *after* the await returns) are both unusable here.
    // A real microtask turn is the correct, minimal primitive for this.
    await Promise.resolve();
    fixture.detectChanges();

    // Reloads the draft after a successful save.
    httpMock.expectOne(draftUrl).flush({
      schema_id: schemaId,
      label: 'My Draft',
      abstract_schema: false,
      extend_schema_ids: [],
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    });
    httpMock.expectOne((request) => request.url === draftUrl).flush('[] a <urn:Thing> .');

    await fixture.whenStable();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Edit draft');
  });

  it('prefills the form from an existing draft and PUTs changes on save', async () => {
    const fixture = await createComponentWithExistingDraft();

    const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.value).toBe('<urn:existing> a <urn:Thing> .');
    const labelInput = fixture.nativeElement.querySelector(
      'input[type="text"]',
    ) as HTMLInputElement;
    expect(labelInput.value).toBe('Existing Draft');

    setLabel(fixture, 'Updated Draft');
    fixture.detectChanges();
    clickButton(fixture, 'Save changes');

    const request = httpMock.expectOne(draftUrl);
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({
      label: 'Updated Draft',
      shacl_document: '<urn:existing> a <urn:Thing> .',
      abstract_schema: false,
      extend_schema_ids: [],
    });
    request.flush(null, { status: 204, statusText: 'No Content' });

    // See the identical note in the previous test - a microtask tick is needed before the
    // reload's own HTTP request is actually dispatched.
    await Promise.resolve();
    fixture.detectChanges();

    // Reloads the draft after a successful save.
    httpMock.expectOne(draftUrl).flush({
      schema_id: schemaId,
      label: 'Updated Draft',
      abstract_schema: false,
      extend_schema_ids: [],
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    });
    httpMock.expectOne((request) => request.url === draftUrl).flush('<urn:existing> a <urn:Thing> .');

    await fixture.whenStable();
  });

  it('deletes the open draft and returns to the empty create state', async () => {
    const fixture = await createComponentWithExistingDraft();

    clickButton(fixture, 'Delete draft');

    const request = httpMock.expectOne(draftUrl);
    expect(request.request.method).toBe('DELETE');
    request.flush(null, { status: 204, statusText: 'No Content' });

    // See the identical note in the previous tests - a microtask tick is needed before the
    // reload's own HTTP request is actually dispatched.
    await Promise.resolve();
    fixture.detectChanges();

    // Reloads the draft, which is now gone.
    httpMock.expectOne(draftUrl).flush('not found', { status: 404, statusText: 'Not Found' });

    await fixture.whenStable();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Start a new draft');
  });

  it("shows the server's own error message for an invalid SHACL document", async () => {
    const fixture = await createComponentWithNoDraft();

    setLabel(fixture, 'Broken Draft');
    setShaclDocument(fixture, 'not valid turtle at all');
    fixture.detectChanges();
    clickButton(fixture, 'Open draft');

    httpMock
      .expectOne(draftUrl)
      .flush(
        { error: 'invalid request body: could not parse SHACL document' },
        { status: 400, statusText: 'Bad Request' },
      );

    await fixture.whenStable();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'invalid request body: could not parse SHACL document',
    );
  });

  it('rejects an empty submission client-side, without any request', async () => {
    const fixture = await createComponentWithNoDraft();

    clickButton(fixture, 'Open draft');
    fixture.detectChanges();

    httpMock.expectNone(draftUrl);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Enter both a label and a SHACL document before submitting.',
    );
  });
});
