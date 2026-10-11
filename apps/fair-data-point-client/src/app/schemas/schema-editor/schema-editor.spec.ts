import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { SchemaEditor } from './schema-editor';

const schemasUrl = `${environment.apiBaseUrl}/api/metadata-schemas`;

function fillLabel(fixture: { nativeElement: HTMLElement }, value: string): void {
  const input = fixture.nativeElement.querySelector('input[type="text"]') as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

function fillShaclDocument(fixture: { nativeElement: HTMLElement }, value: string): void {
  const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
  textarea.value = value;
  textarea.dispatchEvent(new Event('input'));
}

// Not "the first button on the page" - `ShaclDocumentField`'s own "choose a file" button now
// precedes this one in the DOM.
function click(fixture: { nativeElement: HTMLElement }): void {
  const buttons = Array.from(fixture.nativeElement.querySelectorAll('button'));
  const submitButton = buttons.find((candidate) => candidate.textContent?.trim() === 'Create');
  (submitButton as HTMLButtonElement).click();
}

describe('SchemaEditor', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SchemaEditor],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  async function createComponentWithExistingSchemas(): Promise<{ nativeElement: HTMLElement }> {
    const fixture = TestBed.createComponent(SchemaEditor);
    fixture.detectChanges();
    httpMock.expectOne(schemasUrl).flush([
      {
        id: '33333333-3333-3333-3333-333333333333',
        label: 'Base',
        version: '1.0.0',
        target_classes: ['http://www.w3.org/ns/dcat#Dataset'],
        abstract_schema: false,
        created_at: '2026-01-01T00:00:00Z',
      },
    ]);
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('creates a schema draft and navigates to its draft editor', async () => {
    const fixture = await createComponentWithExistingSchemas();
    const navigateSpy = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    fillLabel(fixture, 'My Schema');
    fillShaclDocument(fixture, '@prefix sh: <http://www.w3.org/ns/shacl#> . [] a sh:NodeShape .');
    fixture.detectChanges();
    click(fixture);

    const request = httpMock.expectOne(schemasUrl);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      label: 'My Schema',
      shacl_document: '@prefix sh: <http://www.w3.org/ns/shacl#> . [] a sh:NodeShape .',
      abstract_schema: false,
      extend_schema_ids: [],
    });
    request.flush({ id: 'new-schema-id' }, { status: 201, statusText: 'Created' });

    await fixture.whenStable();

    expect(navigateSpy).toHaveBeenCalledWith(['/schemas', 'new-schema-id', 'draft']);
  });

  it('rejects an empty submission client-side, without any request', async () => {
    const fixture = await createComponentWithExistingSchemas();

    click(fixture);
    fixture.detectChanges();

    httpMock.expectNone(schemasUrl);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Enter both a label and a SHACL document before submitting.',
    );
  });

  it("shows the server's own error message for an invalid SHACL document", async () => {
    const fixture = await createComponentWithExistingSchemas();

    fillLabel(fixture, 'Broken Schema');
    fillShaclDocument(fixture, 'not valid turtle at all');
    fixture.detectChanges();
    click(fixture);

    httpMock
      .expectOne(schemasUrl)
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

  it('falls back to a generic error banner when the failure body has no message', async () => {
    const fixture = await createComponentWithExistingSchemas();

    fillLabel(fixture, 'Broken Schema');
    fillShaclDocument(fixture, 'not valid turtle at all');
    fixture.detectChanges();
    click(fixture);

    httpMock
      .expectOne(schemasUrl)
      .flush('boom', { status: 500, statusText: 'Internal Server Error' });

    await fixture.whenStable();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Unable to create this schema.',
    );
  });
});
