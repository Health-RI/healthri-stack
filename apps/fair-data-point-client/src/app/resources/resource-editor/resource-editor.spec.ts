import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { RdfMediaType } from '../../core/rdf-media-type';
import { ResourceEditor } from './resource-editor';

const schemaId = '11111111-1111-1111-1111-111111111111';
const resourceId = '22222222-2222-2222-2222-222222222222';
const TARGET_CLASS = 'urn:e2e:Thing';
const TITLE_PATH = 'http://purl.org/dc/terms/title';

const schemasUrl = `${environment.apiBaseUrl}/api/metadata-schemas`;
const schemaUrl = `${schemasUrl}/${schemaId}`;
const effectiveShaclUrl = `${schemaUrl}/effective-shacl`;
const submitUrl = `${schemasUrl}/${schemaId}/resources`;
const validateUrl = `${submitUrl}/validate`;
const resourceUrl = `${environment.apiBaseUrl}/api/resources/${resourceId}`;

const shaclFixture = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

<urn:test:shape> a sh:NodeShape ;
  sh:targetClass ex:Thing ;
  sh:property [ sh:path dct:title ; sh:name "Title" ; sh:datatype xsd:string ; sh:order 0 ] .
`;

const schemaSummaryFixture = {
  id: schemaId,
  label: 'Thing Schema',
  version: '1.0.0',
  target_classes: [TARGET_CLASS],
  abstract_schema: false,
  created_at: '2026-01-01T00:00:00Z',
};

function titleInput(fixture: ComponentFixture<ResourceEditor>): HTMLInputElement {
  return (fixture.nativeElement as HTMLElement).querySelector(
    'input[type="text"]',
  ) as HTMLInputElement;
}

function setInputValue(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

function clickButton(fixture: ComponentFixture<ResourceEditor>, name: string): void {
  const buttons = Array.from(
    (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
  ) as HTMLButtonElement[];
  const button = buttons.find((candidate) => candidate.textContent?.trim() === name);
  button?.click();
}

describe('ResourceEditor', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ResourceEditor],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  async function flushSchemaAndShacl(fixture: ComponentFixture<ResourceEditor>): Promise<void> {
    httpMock.expectOne(schemaUrl).flush(schemaSummaryFixture);
    httpMock
      .expectOne(effectiveShaclUrl)
      .flush(shaclFixture, { headers: { 'Content-Type': RdfMediaType.turtle } });
    // Both resources' values settle through a microtask-scheduled effect queue, not synchronously
    // within flush() - see the angular-keycloak-app skill's rxResource testing notes.
    await Promise.resolve();
    fixture.detectChanges();
  }

  async function createComponentForCreate(): Promise<ComponentFixture<ResourceEditor>> {
    const fixture = TestBed.createComponent(ResourceEditor);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    await flushSchemaAndShacl(fixture);
    return fixture;
  }

  it('submits a new resource generated from the form and navigates to it on success', async () => {
    const fixture = await createComponentForCreate();
    const navigateSpy = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    setInputValue(titleInput(fixture), 'My Thing');
    fixture.detectChanges();
    clickButton(fixture, 'Submit');

    const request = httpMock.expectOne(submitUrl);
    expect(request.request.headers.get('Content-Type')).toBe(RdfMediaType.turtle);
    expect(request.request.body as string).toContain('My Thing');
    expect(request.request.body as string).toMatch(/urn:uuid:[0-9a-f-]+/);
    request.flush({ id: resourceId }, { status: 201, statusText: 'Created' });

    expect(navigateSpy).toHaveBeenCalledWith(['/schemas', schemaId, 'resources', resourceId]);
  });

  it('renders a 422 validation report inline instead of navigating', async () => {
    const fixture = await createComponentForCreate();
    const navigateSpy = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    setInputValue(titleInput(fixture), 'My Thing');
    fixture.detectChanges();
    clickButton(fixture, 'Submit');

    httpMock.expectOne(submitUrl).flush(
      {
        conforms: false,
        violations: [
          { focus_node: 'urn:x', result_path: TITLE_PATH, message: 'too long' },
        ],
      },
      { status: 422, statusText: 'Unprocessable Entity' },
    );
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('too long');
    expect(navigateSpy).not.toHaveBeenCalled();
  });

  it('shows a generic error banner for a non-validation failure', async () => {
    const fixture = await createComponentForCreate();

    setInputValue(titleInput(fixture), 'My Thing');
    fixture.detectChanges();
    clickButton(fixture, 'Submit');

    httpMock
      .expectOne(submitUrl)
      .flush('boom', { status: 500, statusText: 'Internal Server Error' });
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Unable to submit this resource.',
    );
  });

  it('prefills the form from the existing resource and PUTs on save', async () => {
    const fixture = TestBed.createComponent(ResourceEditor);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('id', resourceId);
    fixture.detectChanges();

    await flushSchemaAndShacl(fixture);
    httpMock
      .expectOne(
        (request) => request.url === resourceUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush(
        '@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> . ' +
          '<urn:test:existing> a ex:Thing ; dct:title "Existing Title" .',
      );
    await Promise.resolve();
    fixture.detectChanges();

    expect(titleInput(fixture).value).toBe('Existing Title');

    const navigateSpy = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    setInputValue(titleInput(fixture), 'Updated Title');
    fixture.detectChanges();
    clickButton(fixture, 'Save changes');

    const request = httpMock.expectOne(resourceUrl);
    expect(request.request.method).toBe('PUT');
    expect(request.request.body as string).toContain('Updated Title');
    expect(request.request.body as string).toContain('urn:test:existing');
    request.flush(null, { status: 204, statusText: 'No Content' });

    expect(navigateSpy).toHaveBeenCalledWith(['/schemas', schemaId, 'resources', resourceId]);
  });

  it('checks validity without navigating or persisting, showing a conforms message', async () => {
    const fixture = await createComponentForCreate();
    const navigateSpy = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    setInputValue(titleInput(fixture), 'My Thing');
    fixture.detectChanges();
    clickButton(fixture, 'Check');

    const request = httpMock.expectOne(validateUrl);
    expect(request.request.headers.get('Content-Type')).toBe(RdfMediaType.turtle);
    expect(request.request.body as string).toContain('My Thing');
    request.flush({ conforms: true, violations: [] });
    fixture.detectChanges();

    httpMock.expectNone(submitUrl);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'This resource conforms to the schema.',
    );
    expect(navigateSpy).not.toHaveBeenCalled();
  });

  it('checks validity and renders violations inline, without navigating or persisting', async () => {
    const fixture = await createComponentForCreate();

    clickButton(fixture, 'Check');

    httpMock.expectOne(validateUrl).flush({
      conforms: false,
      violations: [{ focus_node: 'urn:x', result_path: TITLE_PATH, message: 'too long' }],
    });
    fixture.detectChanges();

    httpMock.expectNone(submitUrl);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('too long');
  });

  it('blocks submission client-side for a non-URL value in a uri field, via native form validation', async () => {
    const uriShaclFixture = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

<urn:test:shape> a sh:NodeShape ;
  sh:targetClass ex:Thing ;
  sh:property [ sh:path ex:homepage ; sh:name "Homepage" ; sh:nodeKind sh:IRI ; sh:order 0 ] .
`;
    const fixture = TestBed.createComponent(ResourceEditor);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();
    httpMock.expectOne(schemaUrl).flush(schemaSummaryFixture);
    httpMock
      .expectOne(effectiveShaclUrl)
      .flush(uriShaclFixture, { headers: { 'Content-Type': RdfMediaType.turtle } });
    await Promise.resolve();
    fixture.detectChanges();

    const homepageInput = (fixture.nativeElement as HTMLElement).querySelector(
      'input[type="url"]',
    ) as HTMLInputElement;
    setInputValue(homepageInput, 'not-a-url');
    fixture.detectChanges();

    clickButton(fixture, 'Submit');
    httpMock.expectNone(submitUrl);

    clickButton(fixture, 'Check');
    httpMock.expectNone(validateUrl);

    setInputValue(homepageInput, 'https://example.org/');
    fixture.detectChanges();
    clickButton(fixture, 'Check');

    httpMock.expectOne(validateUrl).flush({ conforms: true, violations: [] });
  });

  it('switches to raw Turtle and rejects an empty submission client-side, without any request', async () => {
    const fixture = await createComponentForCreate();

    clickButton(fixture, 'Edit raw Turtle instead');
    fixture.detectChanges();

    const textarea = (fixture.nativeElement as HTMLElement).querySelector(
      'textarea',
    ) as HTMLTextAreaElement;
    // Pre-filled from the generated document, not blank.
    expect(textarea.value).toContain('urn:uuid:');

    textarea.value = '   ';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    clickButton(fixture, 'Submit');
    fixture.detectChanges();

    httpMock.expectNone(submitUrl);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Enter some Turtle before submitting.',
    );
  });
});
