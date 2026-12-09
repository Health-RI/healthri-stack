import { type HttpRequest, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { testConfig } from '../../../testing/test-config';
import { RdfMediaType } from '../../core/rdf-media-type';
import { FlashMessageService } from '../../shared/flash-message/flash-message.service';
import { SchemaDraftEditor } from './schema-draft-editor';

const schemaId = '11111111-1111-1111-1111-111111111111';
const schemasUrl = `${testConfig.apiBaseUrl}/api/metadata-schemas`;
const schemaUrl = `${schemasUrl}/${schemaId}`;
const draftUrl = `${schemaUrl}/draft`;
const baseSchemaId = '22222222-2222-2222-2222-222222222222';
const TURTLE = RdfMediaType.turtle;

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

const baseSchema = {
  id: baseSchemaId,
  label: 'Base',
  version: '1.0.0',
  target_classes: ['urn:Thing'],
  abstract_schema: false,
  created_at: '2026-01-01T00:00:00Z',
};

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

  /** An open draft shows the release panel, which asks for its compatibility report on render. */
  function flushCompatibility(): void {
    httpMock
      .match((request) => request.url === `${draftUrl}/compatibility`)
      .forEach((request) =>
        request.flush({
          checked_against_version_id: null,
          total_checked: 0,
          still_conforming: 0,
          per_version: [],
          regressions: [],
        }),
      );
  }

  const isPickerSearch = (request: HttpRequest<unknown>): boolean =>
    request.url === schemasUrl &&
    request.params.get('page_size') === '10' &&
    !request.params.has('ids');

  /**
   * The schema picker is only on screen once the draft has loaded, and searches on render: let
   * the microtask queue and rendering run until its request is out, then answer it with one match.
   */
  async function flushPickerMatches(fixture: { detectChanges: () => void }): Promise<void> {
    for (let turn = 0; turn < 5; turn++) {
      await Promise.resolve();
      fixture.detectChanges();
      const [search] = httpMock.match(isPickerSearch);
      if (search !== undefined) {
        search.flush({ items: [baseSchema], total: 1, page: 1, page_size: 10 });
        return;
      }
    }
    throw new Error('The schema picker never searched.');
  }

  /** Answers the picker's lookup of the chosen schemas' names. */
  function flushChosenNames(): void {
    httpMock
      .expectOne((request) => request.url === schemasUrl && request.params.has('ids'))
      .flush({ items: [baseSchema], total: 1, page: 1, page_size: 100 });
  }

  /** With no draft open, the editor loads the current released version to start from. */
  async function flushStartingPoint(fixture: { detectChanges: () => void }): Promise<void> {
    await Promise.resolve();
    fixture.detectChanges();
    httpMock
      .expectOne((request) => request.url === schemaUrl && request.headers.get('Accept') !== TURTLE)
      .flush({
        id: schemaId,
        label: 'Current Label',
        version: '1.0.0',
        target_classes: ['urn:Thing'],
        abstract_schema: true,
        extend_schema_ids: [baseSchemaId],
        created_at: '2026-01-01T00:00:00Z',
        resource_count: 0,
      });
    httpMock
      .expectOne((request) => request.url === schemaUrl && request.headers.get('Accept') === TURTLE)
      .flush('<urn:current> a <urn:Thing> .');
    await Promise.resolve();
    fixture.detectChanges();
  }

  async function createComponentWithNoDraft(): Promise<{
    nativeElement: HTMLElement;
    detectChanges: () => void;
  }> {
    const fixture = TestBed.createComponent(SchemaDraftEditor);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    httpMock.expectOne(draftUrl).flush('not found', { status: 404, statusText: 'Not Found' });
    await flushStartingPoint(fixture);
    await flushPickerMatches(fixture);
    flushChosenNames();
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
    await Promise.resolve();
    fixture.detectChanges();
    await flushPickerMatches(fixture);
    flushCompatibility();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('opens a new draft when none exists yet, then navigates back to the schema', async () => {
    const fixture = await createComponentWithNoDraft();
    const navigateSpy = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const flashSpy = jest.spyOn(TestBed.inject(FlashMessageService), 'show');

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Start a draft');

    setLabel(fixture, 'My Draft');
    setShaclDocument(fixture, '@prefix sh: <http://www.w3.org/ns/shacl#> . [] a sh:NodeShape .');
    fixture.detectChanges();
    clickButton(fixture, 'Start draft');

    const request = httpMock.expectOne(draftUrl);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      label: 'My Draft',
      shacl_document: '@prefix sh: <http://www.w3.org/ns/shacl#> . [] a sh:NodeShape .',
      // What the current released version had, since the draft starts from it.
      abstract_schema: true,
      extend_schema_ids: [baseSchemaId],
    });
    request.flush(null, { status: 201, statusText: 'Created' });

    expect(navigateSpy).toHaveBeenCalledWith(['/schemas', schemaId]);
    expect(flashSpy).toHaveBeenCalledWith(expect.stringContaining('Draft opened.'));
  });

  it('prefills the form from an existing draft, PUTs changes on save, and reloads it in place', async () => {
    const fixture = await createComponentWithExistingDraft();
    const navigateSpy = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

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

    // Editing an already-open draft reloads it in place rather than navigating away - only
    // creating a brand-new draft (the "opens a new draft" case above) does that. `reload()`
    // doesn't refetch synchronously, same gotcha as the chained-rxResource tests elsewhere.
    await Promise.resolve();
    fixture.detectChanges();
    httpMock.expectOne(draftUrl).flush({
      schema_id: schemaId,
      label: 'Updated Draft',
      abstract_schema: false,
      extend_schema_ids: [],
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    });
    httpMock.expectOne((req) => req.url === draftUrl).flush('<urn:existing> a <urn:Thing> .');
    // The form is shown afresh once the draft is back, and its picker searches again.
    await flushPickerMatches(fixture);
    flushCompatibility();
    await fixture.whenStable();

    expect(navigateSpy).not.toHaveBeenCalled();
  });

  it('releases from the draft page, and only once what is on screen is saved', async () => {
    const fixture = await createComponentWithExistingDraft();
    const text = (): string => (fixture.nativeElement as HTMLElement).textContent ?? '';
    const releaseButton = (): HTMLButtonElement =>
      Array.from(fixture.nativeElement.querySelectorAll('button')).find(
        (candidate) => (candidate as HTMLButtonElement).textContent?.trim() === 'Release version',
      ) as HTMLButtonElement;

    expect(text()).toContain('Release this draft');
    expect(text()).not.toContain('Save your changes before releasing');

    setLabel(fixture, 'Edited but not saved');
    fixture.detectChanges();
    expect(text()).toContain('Save your changes before releasing');
    expect(releaseButton().disabled).toBe(true);
  });

  it('shows a release in the versions list once it is released', async () => {
    const fixture = await createComponentWithExistingDraft();
    const navigateSpy = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const flashSpy = jest.spyOn(TestBed.inject(FlashMessageService), 'show');

    (
      fixture as unknown as { componentInstance: { onReleased: (v: string) => void } }
    ).componentInstance.onReleased('1.1.0');

    expect(flashSpy).toHaveBeenCalledWith('Version 1.1.0 is released.');
    expect(navigateSpy).toHaveBeenCalledWith(['/schemas', schemaId, 'versions']);
  });

  it('deletes the open draft of a released schema and returns to the empty create state', async () => {
    const fixture = await createComponentWithExistingDraft();

    clickButton(fixture, 'Delete draft');

    const request = httpMock.expectOne(draftUrl);
    expect(request.request.method).toBe('DELETE');
    request.flush(null, { status: 204, statusText: 'No Content' });

    // The schema still exists, so the editor reloads into its empty state.
    await Promise.resolve();
    fixture.detectChanges();
    httpMock
      .expectOne((req) => req.url === schemaUrl && req.headers.get('Accept') !== TURTLE)
      .flush({ ...baseSchema, id: schemaId });
    await Promise.resolve();
    fixture.detectChanges();
    httpMock.expectOne(draftUrl).flush('not found', { status: 404, statusText: 'Not Found' });
    await flushStartingPoint(fixture);
    await flushPickerMatches(fixture);
    flushChosenNames();

    await fixture.whenStable();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Start a draft');
  });

  it('goes to the drafts when discarding the draft of a never-released schema removed the schema', async () => {
    const fixture = await createComponentWithExistingDraft();
    const navigateSpy = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const flashSpy = jest.spyOn(TestBed.inject(FlashMessageService), 'show');

    clickButton(fixture, 'Delete draft');
    httpMock.expectOne(draftUrl).flush(null, { status: 204, statusText: 'No Content' });
    await Promise.resolve();
    fixture.detectChanges();
    httpMock
      .expectOne((req) => req.url === schemaUrl && req.headers.get('Accept') !== TURTLE)
      .flush('not found', { status: 404, statusText: 'Not Found' });

    expect(flashSpy).toHaveBeenCalledWith(expect.stringContaining('Draft discarded.'));
    expect(navigateSpy).toHaveBeenCalledWith(['/schemas/drafts']);
  });

  it("shows the server's own error message for an invalid SHACL document", async () => {
    const fixture = await createComponentWithNoDraft();

    setLabel(fixture, 'Broken Draft');
    setShaclDocument(fixture, 'not valid turtle at all');
    fixture.detectChanges();
    clickButton(fixture, 'Start draft');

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

  it('starts a new draft from the current released version, with its composition', async () => {
    const fixture = await createComponentWithNoDraft();
    const navigateSpy = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const flashSpy = jest.spyOn(TestBed.inject(FlashMessageService), 'show');

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'starts from the current released version',
    );
    clickButton(fixture, 'Start draft');

    const request = httpMock.expectOne(draftUrl);
    expect(request.request.body).toEqual({
      label: 'Current Label',
      shacl_document: '<urn:current> a <urn:Thing> .',
      abstract_schema: true,
      extend_schema_ids: [baseSchemaId],
    });
    request.flush(null, { status: 201, statusText: 'Created' });

    expect(navigateSpy).toHaveBeenCalledWith(['/schemas', schemaId]);
    expect(flashSpy).toHaveBeenCalledWith(expect.stringContaining('Draft opened.'));
  });

  it('rejects an empty submission client-side, without any request', async () => {
    const fixture = await createComponentWithNoDraft();
    setLabel(fixture, '');
    setShaclDocument(fixture, '');
    fixture.detectChanges();

    clickButton(fixture, 'Start draft');
    fixture.detectChanges();

    httpMock.expectNone(draftUrl);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Enter both a label and a SHACL document before submitting.',
    );
  });

  it('sends the schema chosen in the picker as an extended schema', async () => {
    const fixture = await createComponentWithExistingDraft();

    const matchButton = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('button[aria-pressed]'),
    ).find((candidate) => candidate.textContent?.trim() === 'Base v1.0.0');
    (matchButton as HTMLButtonElement).click();
    fixture.detectChanges();
    flushChosenNames();
    await fixture.whenStable();
    fixture.detectChanges();

    clickButton(fixture, 'Save changes');

    const request = httpMock.expectOne(draftUrl);
    expect(request.request.method).toBe('PUT');
    expect((request.request.body as { extend_schema_ids: string[] }).extend_schema_ids).toEqual([
      baseSchemaId,
    ]);
    request.flush(null, { status: 204, statusText: 'No Content' });
    await Promise.resolve();
    fixture.detectChanges();
    httpMock.expectOne(draftUrl).flush({
      schema_id: schemaId,
      label: 'Existing Draft',
      abstract_schema: false,
      extend_schema_ids: [baseSchemaId],
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    });
    httpMock.expectOne((req) => req.url === draftUrl).flush('<urn:existing> a <urn:Thing> .');
    // The form is shown afresh once the draft is back, and its picker looks everything up again.
    await flushPickerMatches(fixture);
    flushChosenNames();
    flushCompatibility();
    await fixture.whenStable();
  });
});
