import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { testConfig } from '../../../testing/test-config';
import { FlashMessageService } from '../../shared/flash-message/flash-message.service';
import { RdfMediaType } from '../../core/rdf-media-type';
import { ResourceEditor, SAVED_AS_DRAFT_MESSAGE } from './resource-editor';

const schemaId = '11111111-1111-1111-1111-111111111111';
const resourceId = '22222222-2222-2222-2222-222222222222';
const TARGET_CLASS = 'urn:e2e:Thing';
const TITLE_PATH = 'http://purl.org/dc/terms/title';
const DESCRIPTION_PATH = 'http://purl.org/dc/terms/description';

const schemasUrl = `${testConfig.apiBaseUrl}/api/metadata-schemas`;
const schemaUrl = `${schemasUrl}/${schemaId}`;
const effectiveShaclUrl = `${schemaUrl}/effective-shacl`;
const submitUrl = `${testConfig.apiBaseUrl}/api/resources`;
const validateUrl = `${submitUrl}/validate`;
const resourceUrl = `${testConfig.apiBaseUrl}/api/resources/${resourceId}`;

const shaclFixture = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

<urn:test:shape> a sh:NodeShape ;
  sh:targetClass ex:Thing ;
  sh:property [ sh:path dct:title ; sh:name "Title" ; sh:datatype xsd:string ; sh:order 0 ] .
`;

// Two properties, not one - proves a violation's inline error and sidebar "jump" land on the
// *specific* right field among several, not just the only field a trivial schema would offer.
const twoFieldShaclFixture = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

<urn:test:shape> a sh:NodeShape ;
  sh:targetClass ex:Thing ;
  sh:property [ sh:path dct:title ; sh:name "Title" ; sh:datatype xsd:string ; sh:order 0 ] ;
  sh:property [ sh:path dct:description ; sh:name "Description" ; sh:datatype xsd:string ; sh:order 1 ] .
`;

const schemaSummaryFixture = {
  id: schemaId,
  label: 'Thing Schema',
  outdated: false,
  version: '1.0.0',
  target_classes: [TARGET_CLASS],
  abstract_schema: false,
  extend_schema_ids: [],
  created_at: '2026-01-01T00:00:00Z',
  resource_count: 0,
};

// Mirrors a vendored vocabulary schema like DCAT-AP: several target classes, only some of which
// have property shapes of their own - reproduces the bug where the form silently rendered empty
// because the naively-first target class (alphabetically "Empty") had no `sh:property` at all.
const OTHER_CLASS = 'urn:e2e:Other';
const multiTargetClassShaclFixture = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

<urn:test:emptyShape> a sh:NodeShape ;
  sh:targetClass ex:Empty .

<urn:test:otherShape> a sh:NodeShape ;
  sh:targetClass ex:Other ;
  sh:property [ sh:path dct:description ; sh:name "Description" ; sh:datatype xsd:string ; sh:order 0 ] .

<urn:test:thingShape> a sh:NodeShape ;
  sh:targetClass ex:Thing ;
  sh:property [ sh:path dct:title ; sh:name "Title" ; sh:datatype xsd:string ; sh:order 0 ] .
`;

function multiTargetClassSchemaSummaryFixture(
  targetClasses: string[],
): typeof schemaSummaryFixture {
  return { ...schemaSummaryFixture, target_classes: targetClasses };
}

function resourceTypeSelect(fixture: ComponentFixture<ResourceEditor>): HTMLSelectElement | null {
  return (fixture.nativeElement as HTMLElement).querySelector('#resource-editor-type');
}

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

function propertyFieldByLabel(
  fixture: ComponentFixture<ResourceEditor>,
  label: string,
): HTMLElement {
  const fields = Array.from(
    (fixture.nativeElement as HTMLElement).querySelectorAll('.property-field'),
  ) as HTMLElement[];
  const field = fields.find(
    (candidate) => candidate.querySelector('.property-field__label')?.textContent?.trim() === label,
  );
  if (field === undefined) {
    throw new Error(`No property field found for label "${label}"`);
  }
  return field;
}

/** Clicks the error sidebar's entry whose heading matches `label` (e.g. a shape's name). */
function clickSidebarEntry(fixture: ComponentFixture<ResourceEditor>, label: string): void {
  const sidebar = (fixture.nativeElement as HTMLElement).querySelector(
    '.resource-editor__error-sidebar',
  );
  const buttons = Array.from(sidebar?.querySelectorAll('button') ?? []) as HTMLButtonElement[];
  const button = buttons.find((candidate) => candidate.textContent?.includes(label));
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

  /**
   * Create mode's schema picker searches the schemas itself (one short page) and, for the schema
   * the route names, asks for its name by id; neither list is the whole set of schemas.
   */
  async function flushSchemaList(fixture: ComponentFixture<ResourceEditor>): Promise<void> {
    // The picker is a child: its own searches start on a later change detection pass and effect tick.
    fixture.detectChanges();
    await Promise.resolve();
    fixture.detectChanges();
    httpMock
      .expectOne(
        (req) =>
          req.url === schemasUrl && req.params.get('page_size') === '10' && !req.params.has('ids'),
      )
      .flush({ items: [schemaSummaryFixture], total: 1, page: 1, page_size: 10 });
    for (const request of httpMock.match(
      (req) => req.url === schemasUrl && req.params.has('ids'),
    )) {
      request.flush({ items: [schemaSummaryFixture], total: 1, page: 1, page_size: 100 });
    }
  }

  async function flushSchemaAndShacl(
    fixture: ComponentFixture<ResourceEditor>,
    { creating = true }: { creating?: boolean } = {},
  ): Promise<void> {
    httpMock.expectOne(schemaUrl).flush(schemaSummaryFixture);
    httpMock
      .expectOne(effectiveShaclUrl)
      .flush(shaclFixture, { headers: { 'Content-Type': RdfMediaType.turtle } });
    // Both resources' values settle through a microtask-scheduled effect queue, not synchronously
    // within flush() - see the angular-keycloak-app skill's rxResource testing notes.
    await Promise.resolve();
    fixture.detectChanges();
    if (creating) {
      await flushSchemaList(fixture);
    }
  }

  /**
   * The edit form of a resource linked to schemas is built from the record's own merged shapes:
   * every linked schema at its linked version (`GET /resources/{id}/effective-shacl`). Its classes
   * are read from those shapes, so no schema summary is asked for.
   */
  async function flushRecordShacl(
    fixture: ComponentFixture<ResourceEditor>,
    shacl: string = shaclFixture,
  ): Promise<void> {
    await Promise.resolve();
    fixture.detectChanges();
    httpMock
      .expectOne(`${resourceUrl}/effective-shacl`)
      .flush(shacl, { headers: { 'Content-Type': RdfMediaType.turtle } });
    await Promise.resolve();
    fixture.detectChanges();
  }

  async function createComponentForCreate(): Promise<ComponentFixture<ResourceEditor>> {
    const fixture = TestBed.createComponent(ResourceEditor);
    fixture.componentRef.setInput('schemaId', schemaId);
    // Arrived with a type already chosen, so the form is there to fill in straight away.
    fixture.componentRef.setInput('type', TARGET_CLASS);
    fixture.detectChanges();

    await flushSchemaAndShacl(fixture);
    return fixture;
  }

  async function createComponentWithTwoFields(): Promise<ComponentFixture<ResourceEditor>> {
    const fixture = TestBed.createComponent(ResourceEditor);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('type', TARGET_CLASS);
    fixture.detectChanges();

    httpMock.expectOne(schemaUrl).flush(schemaSummaryFixture);
    httpMock
      .expectOne(effectiveShaclUrl)
      .flush(twoFieldShaclFixture, { headers: { 'Content-Type': RdfMediaType.turtle } });
    await Promise.resolve();
    fixture.detectChanges();
    await flushSchemaList(fixture);
    return fixture;
  }

  it('submits a new resource generated from the form and navigates to it on success', async () => {
    const fixture = await createComponentForCreate();
    const navigateSpy = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    setInputValue(titleInput(fixture), 'My Thing');
    fixture.detectChanges();
    clickButton(fixture, 'Create resource');

    const request = httpMock.expectOne((req) => req.url === submitUrl);
    expect(request.request.headers.get('Content-Type')).toBe(RdfMediaType.turtle);
    expect(request.request.body as string).toContain('My Thing');
    expect(request.request.body as string).toMatch(/urn:uuid:[0-9a-f-]+/);
    request.flush(
      {
        id: resourceId,
        results: [
          { schema_id: schemaId, conforms: true, report: { conforms: true, violations: [] } },
        ],
      },
      { status: 201, statusText: 'Created' },
    );

    expect(navigateSpy).toHaveBeenCalledWith(['/resources', resourceId]);
  });

  it('renders a 422 validation report inline instead of navigating', async () => {
    const fixture = await createComponentForCreate();
    const navigateSpy = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    setInputValue(titleInput(fixture), 'My Thing');
    fixture.detectChanges();
    clickButton(fixture, 'Create resource');

    httpMock
      .expectOne((req) => req.url === submitUrl)
      .flush(
        [
          {
            schema_id: schemaId,
            conforms: false,
            report: {
              conforms: false,
              violations: [{ focus_node: 'urn:x', result_path: TITLE_PATH, message: 'too long' }],
            },
          },
        ],
        { status: 422, statusText: 'Unprocessable Entity' },
      );
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('too long');
    expect(navigateSpy).not.toHaveBeenCalled();
  });

  it('leaves a "saved" message for the record page once a new resource is created', async () => {
    const fixture = await createComponentForCreate();
    jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const flash = jest.spyOn(TestBed.inject(FlashMessageService), 'show');

    setInputValue(titleInput(fixture), 'My Thing');
    fixture.detectChanges();
    clickButton(fixture, 'Create resource');
    httpMock
      .expectOne((req) => req.url === submitUrl)
      .flush({ id: resourceId, results: [] }, { status: 201, statusText: 'Created' });

    expect(flash).toHaveBeenCalledWith('The resource is created.');
  });

  it('puts a violation in plain words, offers to save a draft anyway, and explains what that does', async () => {
    const fixture = await createComponentForCreate();

    clickButton(fixture, 'Create resource');
    httpMock
      .expectOne((req) => req.url === submitUrl)
      .flush(
        [
          {
            schema_id: schemaId,
            conforms: false,
            report: {
              conforms: false,
              violations: [
                {
                  focus_node: 'urn:x',
                  result_path: TITLE_PATH,
                  message: 'MinCount(1) not satisfied',
                },
              ],
            },
          },
        ],
        { status: 422, statusText: 'Unprocessable Entity' },
      );
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Title is required: add a value.');
    expect(text).not.toContain('MinCount');
    expect(text).toContain('1 point needs attention');
    expect(text).toContain('Save as a draft anyway');
    expect(text).toContain('Only you can see it, and it is not linked to the schema');
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('[aria-invalid="true"]'),
    ).not.toBeNull();
  });

  it('saves a record that does not meet its schema as a draft, never as published', async () => {
    const fixture = await createComponentForCreate();
    const navigateSpy = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const flash = jest.spyOn(TestBed.inject(FlashMessageService), 'show');
    clickButton(fixture, 'Create resource');
    httpMock
      .expectOne((req) => req.url === submitUrl)
      .flush(
        [
          {
            schema_id: schemaId,
            conforms: false,
            report: {
              conforms: false,
              violations: [
                {
                  focus_node: 'urn:x',
                  result_path: TITLE_PATH,
                  message: 'MinCount(1) not satisfied',
                },
              ],
            },
          },
        ],
        { status: 422, statusText: 'Unprocessable Entity' },
      );
    fixture.detectChanges();

    clickButton(fixture, 'Save as a draft anyway');

    const request = httpMock.expectOne((req) => req.url === `${submitUrl}/draft`);
    expect(request.request.params.get('force')).toBe('true');
    request.flush({ id: resourceId, results: [] }, { status: 201, statusText: 'Created' });
    expect(flash).toHaveBeenCalledWith(SAVED_AS_DRAFT_MESSAGE);
    expect(navigateSpy).toHaveBeenCalledWith(['/resources', resourceId]);
  });

  it('leaves the heading and breadcrumbs to the page that holds it when embedded', async () => {
    const fixture = TestBed.createComponent(ResourceEditor);
    fixture.componentRef.setInput('embedded', true);
    fixture.detectChanges();
    await flushSchemaList(fixture);

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('h1')).toBeNull();
    expect(element.querySelector('mdp-breadcrumbs')).toBeNull();
  });

  it('cancels back to the catalogue when creating', async () => {
    const fixture = await createComponentForCreate();

    const cancel = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('a')).find(
      (link) => link.textContent?.trim() === 'Cancel',
    );
    expect(cancel?.getAttribute('href')).toBe('/resources');
  });

  it('shows a generic error banner for a non-validation failure', async () => {
    const fixture = await createComponentForCreate();

    setInputValue(titleInput(fixture), 'My Thing');
    fixture.detectChanges();
    clickButton(fixture, 'Create resource');

    httpMock
      .expectOne((req) => req.url === submitUrl)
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

    httpMock
      .expectOne(
        (request) =>
          request.url === resourceUrl && request.headers.get('Accept') !== RdfMediaType.turtle,
      )
      .flush({
        id: resourceId,
        owned_by_me: true,
        state: 'published',
        created_at: '2026-01-01T00:00:00Z',
        schema_links: [
          {
            schema_id: schemaId,
            metadata_schema_version_id: 'v1',
            version: '1.0.0',
            label: 'Thing Schema',
            outdated: false,
          },
        ],
      });
    await flushRecordShacl(fixture);
    httpMock
      .expectOne(
        (request) =>
          request.url === resourceUrl && request.headers.get('Accept') === RdfMediaType.turtle,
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

    expect(navigateSpy).toHaveBeenCalledWith(['/resources', resourceId]);
  });

  /** Opens the edit form of a resource linked to `Thing Schema v1.0.0`, its title filled in. */
  async function openLinkedEdit(): Promise<ComponentFixture<ResourceEditor>> {
    const fixture = TestBed.createComponent(ResourceEditor);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('id', resourceId);
    fixture.detectChanges();
    httpMock
      .expectOne(
        (request) =>
          request.url === resourceUrl && request.headers.get('Accept') !== RdfMediaType.turtle,
      )
      .flush({
        id: resourceId,
        owned_by_me: true,
        state: 'published',
        created_at: '2026-01-01T00:00:00Z',
        schema_links: [
          {
            schema_id: schemaId,
            metadata_schema_version_id: 'v1',
            version: '1.0.0',
            label: 'Thing Schema',
            outdated: true,
          },
        ],
      });
    await flushRecordShacl(fixture);
    httpMock
      .expectOne(
        (request) =>
          request.url === resourceUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush(
        '@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> . ' +
          '<urn:test:existing> a ex:Thing ; dct:title "Existing Title" .',
      );
    await Promise.resolve();
    fixture.detectChanges();
    return fixture;
  }

  it('checks an edit the way saving it would, against the version the resource is linked to', async () => {
    const fixture = await openLinkedEdit();

    clickButton(fixture, 'Check');

    const request = httpMock.expectOne(`${resourceUrl}/validate`);
    expect(request.request.method).toBe('POST');
    expect(request.request.params.has('schema_ids')).toBe(false);
    request.flush([
      { schema_id: schemaId, conforms: true, report: { conforms: true, violations: [] } },
    ]);
    await Promise.resolve();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Everything checks out');
  });

  it('builds an edit of a record linked to two schemas from both, and reports each problem once', async () => {
    const fixture = TestBed.createComponent(ResourceEditor);
    fixture.componentRef.setInput('id', resourceId);
    fixture.detectChanges();
    httpMock
      .expectOne(
        (request) =>
          request.url === resourceUrl && request.headers.get('Accept') !== RdfMediaType.turtle,
      )
      .flush({
        id: resourceId,
        owned_by_me: true,
        state: 'published',
        created_at: '2026-01-01T00:00:00Z',
        schema_links: [
          {
            schema_id: 'hri',
            metadata_schema_version_id: 'v1',
            version: '2.0.0',
            label: 'Health-RI',
            outdated: false,
          },
          {
            schema_id: 'dcat',
            metadata_schema_version_id: 'v2',
            version: '3.0.0',
            label: 'DCAT-AP',
            outdated: false,
          },
        ],
      });
    await flushRecordShacl(fixture);
    httpMock
      .expectOne(
        (request) =>
          request.url === resourceUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush(
        '@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> . ' +
          '<urn:test:existing> a ex:Thing ; dct:title "Existing Title" .',
      );
    await Promise.resolve();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Checked against Health-RI v2.0.0, DCAT-AP v3.0.0.');

    clickButton(fixture, 'Check');
    const titleMissing = {
      focus_node: 'urn:test:existing',
      result_path: 'http://purl.org/dc/terms/title',
      message: 'MinCount(1) not satisfied',
    };
    httpMock.expectOne(`${resourceUrl}/validate`).flush([
      {
        schema_id: 'hri',
        conforms: false,
        report: { conforms: false, violations: [titleMissing] },
      },
      {
        schema_id: 'dcat',
        conforms: false,
        report: { conforms: false, violations: [titleMissing] },
      },
    ]);
    await Promise.resolve();
    fixture.detectChanges();

    expect(element.textContent).toContain('1 point needs attention');
  });

  it('names the schema link saving an edit anyway would remove', async () => {
    const fixture = await openLinkedEdit();

    clickButton(fixture, 'Save changes');
    httpMock.expectOne(resourceUrl).flush(
      [
        {
          schema_id: schemaId,
          conforms: false,
          report: {
            conforms: false,
            violations: [
              {
                focus_node: 'urn:test:existing',
                result_path: 'http://purl.org/dc/terms/title',
                message: 'MinCount(1) not satisfied',
              },
            ],
          },
        },
      ],
      { status: 422, statusText: 'Unprocessable Entity' },
    );
    await Promise.resolve();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('removes this record’s link to');
    expect(text).toContain('Thing Schema v1.0.0');
  });

  it('shows a nested record the stored resource holds as filled, not as an empty required field', async () => {
    const fixture = TestBed.createComponent(ResourceEditor);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('id', resourceId);
    fixture.componentRef.setInput('type', TARGET_CLASS);
    fixture.detectChanges();

    httpMock
      .expectOne(
        (request) =>
          request.url === resourceUrl && request.headers.get('Accept') !== RdfMediaType.turtle,
      )
      .flush({
        id: resourceId,
        owned_by_me: true,
        state: 'published',
        created_at: '2026-01-01T00:00:00Z',
        schema_links: [],
      });
    await Promise.resolve();
    fixture.detectChanges();
    await flushSchemaAndShacl(fixture, { creating: false });
    httpMock
      .expectOne(
        (request) =>
          request.url === resourceUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush(
        '@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> . ' +
          '@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> . ' +
          '<urn:test:existing> a ex:Thing ; dct:title [ rdfs:label "Health-RI" ] .',
      );
    await Promise.resolve();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(propertyFieldByLabel(fixture, 'Title').textContent).toContain('Health-RI');
    expect(text).not.toMatch(/required field.* empty/);
    expect(text).toContain('All required fields are filled in');
  });

  it('checks validity without navigating or persisting, showing a conforms message', async () => {
    const fixture = await createComponentForCreate();
    const navigateSpy = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    setInputValue(titleInput(fixture), 'My Thing');
    fixture.detectChanges();
    clickButton(fixture, 'Check');

    const request = httpMock.expectOne((req) => req.url === validateUrl);
    expect(request.request.headers.get('Content-Type')).toBe(RdfMediaType.turtle);
    expect(request.request.body as string).toContain('My Thing');
    request.flush([
      { schema_id: schemaId, conforms: true, report: { conforms: true, violations: [] } },
    ]);
    fixture.detectChanges();

    httpMock.expectNone(submitUrl);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'this resource matches the schema.',
    );
    expect(navigateSpy).not.toHaveBeenCalled();
  });

  it('checks validity and renders violations inline, without navigating or persisting', async () => {
    const fixture = await createComponentForCreate();

    clickButton(fixture, 'Check');

    httpMock
      .expectOne((req) => req.url === validateUrl)
      .flush([
        {
          schema_id: schemaId,
          conforms: false,
          report: {
            conforms: false,
            violations: [{ focus_node: 'urn:x', result_path: TITLE_PATH, message: 'too long' }],
          },
        },
      ]);
    fixture.detectChanges();

    httpMock.expectNone(submitUrl);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('too long');
  });

  it('shows a violation inline on only the matching field, and as a clickable sidebar entry', async () => {
    const fixture = await createComponentWithTwoFields();

    clickButton(fixture, 'Check');
    httpMock
      .expectOne((req) => req.url === validateUrl)
      .flush([
        {
          schema_id: schemaId,
          conforms: false,
          report: {
            conforms: false,
            violations: [{ focus_node: 'urn:x', result_path: TITLE_PATH, message: 'too long' }],
          },
        },
      ]);
    fixture.detectChanges();

    const titleField = propertyFieldByLabel(fixture, 'Title');
    const descriptionField = propertyFieldByLabel(fixture, 'Description');
    expect(titleField.classList.contains('property-field--invalid')).toBe(true);
    expect(titleField.textContent).toContain('too long');
    expect(descriptionField.classList.contains('property-field--invalid')).toBe(false);
    expect(descriptionField.textContent).not.toContain('too long');

    const sidebar = (fixture.nativeElement as HTMLElement).querySelector(
      '.resource-editor__error-sidebar',
    );
    expect(sidebar?.textContent).toContain('Title');
    expect(sidebar?.textContent).toContain('too long');
    expect(sidebar?.querySelector('button')).not.toBeNull();
  });

  it('clicking a sidebar violation focuses the matching field, not any other field', async () => {
    const fixture = await createComponentWithTwoFields();

    clickButton(fixture, 'Check');
    httpMock
      .expectOne((req) => req.url === validateUrl)
      .flush([
        {
          schema_id: schemaId,
          conforms: false,
          report: {
            conforms: false,
            violations: [
              { focus_node: 'urn:x', result_path: DESCRIPTION_PATH, message: 'too long' },
            ],
          },
        },
      ]);
    fixture.detectChanges();

    const titleInputEl = propertyFieldByLabel(fixture, 'Title').querySelector(
      'input',
    ) as HTMLInputElement;
    const descriptionInputEl = propertyFieldByLabel(fixture, 'Description').querySelector(
      'input',
    ) as HTMLInputElement;
    const titleFocusSpy = jest.spyOn(titleInputEl, 'focus');
    const descriptionFocusSpy = jest.spyOn(descriptionInputEl, 'focus');

    clickSidebarEntry(fixture, 'Description');

    expect(descriptionFocusSpy).toHaveBeenCalled();
    expect(titleFocusSpy).not.toHaveBeenCalled();
  });

  it('renders a violation with no result_path in the sidebar as plain, non-clickable text', async () => {
    const fixture = await createComponentWithTwoFields();

    clickButton(fixture, 'Check');
    httpMock
      .expectOne((req) => req.url === validateUrl)
      .flush([
        {
          schema_id: schemaId,
          conforms: false,
          report: {
            conforms: false,
            violations: [
              { focus_node: 'urn:x', result_path: null, message: 'shape-level problem' },
            ],
          },
        },
      ]);
    fixture.detectChanges();

    const sidebar = (fixture.nativeElement as HTMLElement).querySelector(
      '.resource-editor__error-sidebar',
    );
    expect(sidebar?.textContent).toContain('shape-level problem');
    expect(sidebar?.textContent).toContain('General');
    expect(sidebar?.querySelector('button')).toBeNull();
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
    fixture.componentRef.setInput('type', TARGET_CLASS);
    fixture.detectChanges();
    httpMock.expectOne(schemaUrl).flush(schemaSummaryFixture);
    httpMock
      .expectOne(effectiveShaclUrl)
      .flush(uriShaclFixture, { headers: { 'Content-Type': RdfMediaType.turtle } });
    await Promise.resolve();
    fixture.detectChanges();
    await flushSchemaList(fixture);

    const homepageInput = (fixture.nativeElement as HTMLElement).querySelector(
      'input[type="url"]',
    ) as HTMLInputElement;
    setInputValue(homepageInput, 'not-a-url');
    fixture.detectChanges();

    clickButton(fixture, 'Create resource');
    httpMock.expectNone(submitUrl);

    clickButton(fixture, 'Check');
    httpMock.expectNone(validateUrl);

    setInputValue(homepageInput, 'https://example.org/');
    fixture.detectChanges();
    clickButton(fixture, 'Check');

    httpMock
      .expectOne((req) => req.url === validateUrl)
      .flush([{ schema_id: schemaId, conforms: true, report: { conforms: true, violations: [] } }]);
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
    clickButton(fixture, 'Create resource');
    fixture.detectChanges();

    httpMock.expectNone(submitUrl);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Enter some Turtle before submitting.',
    );
  });

  async function createComponentWithSeveralTypes(
    inputs: { type?: string } = {},
  ): Promise<ComponentFixture<ResourceEditor>> {
    const fixture = TestBed.createComponent(ResourceEditor);
    fixture.componentRef.setInput('schemaId', schemaId);
    if (inputs.type !== undefined) {
      fixture.componentRef.setInput('type', inputs.type);
    }
    fixture.detectChanges();

    httpMock
      .expectOne(schemaUrl)
      .flush(multiTargetClassSchemaSummaryFixture(['urn:e2e:Empty', OTHER_CLASS, TARGET_CLASS]));
    httpMock
      .expectOne(effectiveShaclUrl)
      .flush(multiTargetClassShaclFixture, { headers: { 'Content-Type': RdfMediaType.turtle } });
    await Promise.resolve();
    fixture.detectChanges();
    await flushSchemaList(fixture);
    return fixture;
  }

  function typeCardLabels(fixture: ComponentFixture<ResourceEditor>): string[] {
    return Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('.resource-editor__type-card'),
      (card) =>
        Array.from(card.children, (part) => part.textContent?.replace(/\s+/g, ' ').trim()).join(
          ' ',
        ),
    );
  }

  it('asks what to describe first, offering only the classes that have a form', async () => {
    const fixture = await createComponentWithSeveralTypes();

    // "Empty" has no sh:property at all, so it is never offered. The other two have one field
    // each, so they stay in the schema's order.
    expect(typeCardLabels(fixture)).toEqual([
      'Other 1 field · 0 required',
      'Thing 1 field · 0 required',
    ]);
    expect(titleInput(fixture)).toBeNull();
  });

  it('shows the form for the chosen type, and "Change type" goes back to choosing', async () => {
    const fixture = await createComponentWithSeveralTypes();

    (
      (fixture.nativeElement as HTMLElement).querySelectorAll(
        '.resource-editor__type-card',
      )[1] as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    expect(titleInput(fixture)).not.toBeNull();
    expect(() => propertyFieldByLabel(fixture, 'Description')).toThrow();

    clickButton(fixture, 'Change type');
    fixture.detectChanges();
    expect(typeCardLabels(fixture)).toHaveLength(2);
  });

  it('skips choosing when a ?type= link already names a class with a form', async () => {
    const fixture = await createComponentWithSeveralTypes({ type: OTHER_CLASS });

    expect(typeCardLabels(fixture)).toEqual([]);
    expect(propertyFieldByLabel(fixture, 'Description')).not.toBeNull();
  });

  it('goes straight to the form when the schema has only one class to describe', async () => {
    const fixture = TestBed.createComponent(ResourceEditor);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();
    await flushSchemaAndShacl(fixture);

    expect(typeCardLabels(fixture)).toEqual([]);
    expect(titleInput(fixture)).not.toBeNull();
    // Nothing else to switch to.
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Change type');
  });

  it('still asks when the ?type= link names a class the schema has no form for', async () => {
    const fixture = await createComponentWithSeveralTypes({ type: 'urn:e2e:Unknown' });

    expect(typeCardLabels(fixture)).toHaveLength(2);
  });

  it('lets a person write Turtle directly instead of choosing a type', async () => {
    const fixture = await createComponentWithSeveralTypes();

    clickButton(fixture, 'Write Turtle directly');
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).querySelector('textarea')).not.toBeNull();
    expect(typeCardLabels(fixture)).toEqual([]);
  });

  describe('required and optional fields', () => {
    const groupedShacl = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

<urn:test:shape> a sh:NodeShape ;
  sh:targetClass ex:Thing ;
  sh:property [ sh:path dct:description ; sh:name "Description" ; sh:datatype xsd:string ; sh:order 0 ] ;
  sh:property [ sh:path dct:title ; sh:name "Title" ; sh:datatype xsd:string ; sh:minCount 1 ; sh:order 1 ] .
`;

    async function open(): Promise<ComponentFixture<ResourceEditor>> {
      const fixture = TestBed.createComponent(ResourceEditor);
      fixture.componentRef.setInput('schemaId', schemaId);
      fixture.componentRef.setInput('type', TARGET_CLASS);
      fixture.detectChanges();
      httpMock.expectOne(schemaUrl).flush(schemaSummaryFixture);
      httpMock
        .expectOne(effectiveShaclUrl)
        .flush(groupedShacl, { headers: { 'Content-Type': RdfMediaType.turtle } });
      await Promise.resolve();
      fixture.detectChanges();
      await flushSchemaList(fixture);
      return fixture;
    }

    it('shows the required fields first and folds the optional ones away', async () => {
      const fixture = await open();
      const element = fixture.nativeElement as HTMLElement;

      expect(element.querySelector('#resource-editor-required')?.textContent).toContain(
        'Required (1)',
      );
      const optional = element.querySelector(
        'details.resource-editor__optional',
      ) as HTMLDetailsElement;
      expect(optional.textContent).toContain('Optional fields (1)');
      expect(optional.open).toBe(false);
    });

    it('opens the optional fields at once when a class has no required ones', async () => {
      const fixture = TestBed.createComponent(ResourceEditor);
      fixture.componentRef.setInput('schemaId', schemaId);
      fixture.componentRef.setInput('type', TARGET_CLASS);
      fixture.detectChanges();
      httpMock.expectOne(schemaUrl).flush(schemaSummaryFixture);
      httpMock
        .expectOne(effectiveShaclUrl)
        .flush(shaclFixture, { headers: { 'Content-Type': RdfMediaType.turtle } });
      await Promise.resolve();
      fixture.detectChanges();
      await flushSchemaList(fixture);

      const optional = (fixture.nativeElement as HTMLElement).querySelector(
        'details.resource-editor__optional',
      ) as HTMLDetailsElement;
      expect(optional.open).toBe(true);
    });

    it('counts the required fields still empty, live', async () => {
      const fixture = await open();
      const status = () =>
        (fixture.nativeElement as HTMLElement)
          .querySelector('[role="status"]')
          ?.textContent?.trim();

      expect(status()).toContain('1 required field empty');

      setInputValue(titleInput(fixture), 'A title');
      fixture.detectChanges();

      expect(status()).toContain('All required fields are filled in');
    });
  });

  it('editing an existing resource defaults the picker to the type it actually is, not the first candidate', async () => {
    const fixture = TestBed.createComponent(ResourceEditor);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('id', resourceId);
    fixture.detectChanges();

    // "Thing" is listed first, but the resource itself is an "Other" - the picker (and its
    // prefilled values) must follow the resource's own rdf:type, not list order.
    httpMock
      .expectOne(
        (request) =>
          request.url === resourceUrl && request.headers.get('Accept') !== RdfMediaType.turtle,
      )
      .flush({
        id: resourceId,
        owned_by_me: true,
        state: 'published',
        created_at: '2026-01-01T00:00:00Z',
        schema_links: [
          {
            schema_id: schemaId,
            metadata_schema_version_id: 'v1',
            version: '1.0.0',
            label: 'Thing Schema',
            outdated: false,
          },
        ],
      });
    await flushRecordShacl(fixture, multiTargetClassShaclFixture);
    httpMock
      .expectOne(
        (request) =>
          request.url === resourceUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush(
        '@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> . ' +
          '<urn:test:existing> a ex:Other ; dct:description "Existing Description" .',
      );
    await Promise.resolve();
    fixture.detectChanges();

    expect(resourceTypeSelect(fixture)?.value).toBe(OTHER_CLASS);
    const descriptionField = propertyFieldByLabel(fixture, 'Description').querySelector(
      'input',
    ) as HTMLInputElement;
    expect(descriptionField.value).toBe('Existing Description');
  });
});
