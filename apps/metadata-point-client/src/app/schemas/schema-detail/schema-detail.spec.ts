import Keycloak from 'keycloak-js';
import { SchemaPermissions } from '../schema-permissions';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { testConfig } from '../../../testing/test-config';
import { FlashMessageService } from '../../shared/flash-message/flash-message.service';
import { RdfMediaType } from '../../core/rdf-media-type';
import { SchemaDetail } from './schema-detail';

const schemaId = '11111111-1111-1111-1111-111111111111';
const schemaUrl = `${testConfig.apiBaseUrl}/api/metadata-schemas/${schemaId}`;
const effectiveShaclUrl = `${schemaUrl}/effective-shacl`;

const SHACL = `
  @prefix sh: <http://www.w3.org/ns/shacl#> .
  @prefix dct: <http://purl.org/dc/terms/> .
  <urn:shape> a sh:NodeShape ; sh:targetClass <http://www.w3.org/ns/dcat#Dataset> ;
    sh:property [ sh:path dct:title ; sh:name "Title" ; sh:minCount 1 ] ,
                [ sh:path dct:description ; sh:name "Description" ] .
`;

function summary(overrides: Record<string, unknown> = {}) {
  return {
    id: schemaId,
    label: 'Dataset schema',
    version: '1.0.0',
    target_classes: ['http://www.w3.org/ns/dcat#Dataset', 'http://www.w3.org/ns/dcat#Empty'],
    abstract_schema: false,
    extend_schema_ids: [],
    created_at: '2026-01-01T00:00:00Z',
    resource_count: 3,
    ...overrides,
  };
}

describe('SchemaDetail', () => {
  let httpMock: HttpTestingController;
  const canChangeSchemas = signal(true);
  const canChange = (): boolean => canChangeSchemas();

  beforeEach(async () => {
    canChangeSchemas.set(true);
    await TestBed.configureTestingModule({
      imports: [SchemaDetail],
      providers: [
        // Signed in: who the person is comes from `GET /me`, which these specs answer.
        { provide: Keycloak, useValue: { authenticated: true } },
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: SchemaPermissions, useValue: { canChange } },
      ],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  /** Opens the page and answers the summary and the effective SHACL it asks for at once. */
  async function open(
    overrides: Record<string, unknown> = {},
    inputs: Record<string, unknown> = {},
    openDraft: Record<string, unknown> | null = null,
  ): Promise<ComponentFixture<SchemaDetail>> {
    const fixture = TestBed.createComponent(SchemaDetail);
    fixture.componentRef.setInput('id', schemaId);
    for (const [name, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(name, value);
    }
    fixture.detectChanges();

    httpMock
      .expectOne((request) => request.url === schemaUrl && !request.headers.has('Accept'))
      .flush(summary(overrides));
    httpMock
      .expectOne(effectiveShaclUrl)
      .flush(SHACL, { headers: { 'Content-Type': RdfMediaType.turtle } });
    answerDraft(openDraft);
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  /** Answers whether a draft is open, which is only asked for someone who may change schemas. */
  function answerDraft(openDraft: Record<string, unknown> | null = null): void {
    for (const request of httpMock.match(`${schemaUrl}/draft`)) {
      if (openDraft === null) {
        request.flush(null, { status: 404, statusText: 'Not Found' });
      } else {
        request.flush(openDraft);
      }
    }
  }

  const root = (fixture: ComponentFixture<unknown>) => fixture.nativeElement as HTMLElement;

  function clickButton(fixture: ComponentFixture<unknown>, label: RegExp): void {
    (Array.from(root(fixture).querySelectorAll('button, [role="tab"]')) as HTMLElement[])
      .find((element) => label.test(element.textContent?.trim() ?? ''))
      ?.click();
    fixture.detectChanges();
  }

  it('is headed by the schema, with its version and a way to create a resource', async () => {
    const fixture = await open();

    expect(root(fixture).querySelector('h1')?.textContent).toContain('Dataset schema');
    expect(root(fixture).querySelector('h1')?.textContent).toContain('v1.0.0');
    const create = root(fixture).querySelector(`a[href="/schemas/${schemaId}/resources/create"]`);
    expect(create?.textContent).toContain('New resource');
    expect(root(fixture).textContent).toContain('View 3 resources');
  });

  it('offers to start a draft to someone who may change schemas, when none is open', async () => {
    const fixture = await open();

    expect(
      root(fixture).querySelector(`a[href="/schemas/${schemaId}/draft"]`)?.textContent,
    ).toContain('Start a draft');
  });

  it('offers to edit the draft when one is open', async () => {
    const fixture = await open({}, {}, { schema_id: schemaId, label: 'Dataset schema' });

    expect(
      root(fixture).querySelector(`a[href="/schemas/${schemaId}/draft"]`)?.textContent,
    ).toContain('Edit draft');
  });

  it('offers no draft management to someone who may not change schemas', async () => {
    canChangeSchemas.set(false);
    const fixture = await open();

    expect(root(fixture).querySelector(`a[href="/schemas/${schemaId}/draft"]`)).toBeNull();
    expect(root(fixture).textContent).not.toContain('draft');
  });

  it('names who created the schema when it is known', async () => {
    const fixture = await open({ created_by: 'Ada Curator' });

    expect(root(fixture).textContent?.replace(/\s+/g, ' ')).toMatch(/Created .* by Ada Curator/);
  });

  it('names no creator when it is not known', async () => {
    const fixture = await open({ created_by: null });

    expect(root(fixture).textContent).toContain('Created');
    expect(root(fixture).textContent).not.toMatch(/\sby\s/);
  });

  it('lists the classes with their field counts, and what has no fields of its own', async () => {
    const fixture = await open();

    const rows = root(fixture).querySelectorAll('.schema-detail__classes tbody tr');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toContain('dcat#Dataset');
    expect(rows[0]?.textContent).toContain('2');
    expect(root(fixture).textContent).toContain('1 more class has no fields of their own');
  });

  it('creates a resource of one class straight from its row', async () => {
    const fixture = await open();

    const link = root(fixture).querySelector(
      '.schema-detail__classes tbody a',
    ) as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe(
      `/schemas/${schemaId}/resources/create?type=http:%2F%2Fwww.w3.org%2Fns%2Fdcat%23Dataset`,
    );
  });

  it('unfolds a class to its fields, with the required ones marked', async () => {
    const fixture = await open();
    expect(root(fixture).querySelector('.schema-detail__fields')).toBeNull();

    clickButton(fixture, /^Fields$/);

    const fields = Array.from(
      root(fixture).querySelectorAll('.schema-detail__fields tbody tr'),
      (row) =>
        Array.from(row.querySelectorAll('td'), (cell) =>
          cell.textContent?.replace(/\s+/g, ' ').trim(),
        ),
    );
    expect(fields).toEqual([
      ['Title required', 'text', '1..*'],
      ['Description', 'text', '0..*'],
    ]);

    clickButton(fixture, /^Hide fields$/);
    expect(root(fixture).querySelector('.schema-detail__fields')).toBeNull();
  });

  it('offers no way to create a resource from an abstract schema', async () => {
    const fixture = await open({ abstract_schema: true });

    expect(
      root(fixture).querySelector(`a[href="/schemas/${schemaId}/resources/create"]`),
    ).toBeNull();
    expect(root(fixture).querySelector('.schema-detail__classes tbody a')).toBeNull();
  });

  it("shows the schema's own SHACL on its tab, fetched only when it is opened", async () => {
    const fixture = await open();
    httpMock.expectNone(
      (request) =>
        request.url === schemaUrl && request.headers.get('Accept') === RdfMediaType.turtle,
    );

    clickButton(fixture, /^SHACL$/);
    await Promise.resolve();
    fixture.detectChanges();
    httpMock
      .expectOne(
        (request) =>
          request.url === schemaUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush('@prefix sh: <http://www.w3.org/ns/shacl#> .');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(root(fixture).querySelector('pre')?.textContent).toContain('sh:');
  });

  it('renders an empty SHACL document instead of hanging on "Loading SHACL shape…"', async () => {
    const fixture = await open();

    clickButton(fixture, /^SHACL$/);
    await Promise.resolve();
    fixture.detectChanges();
    httpMock
      .expectOne(
        (request) =>
          request.url === schemaUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush('');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(root(fixture).textContent).not.toContain('Loading SHACL shape');
    expect(root(fixture).querySelector('pre')).toBeTruthy();
  });

  it('says the schema is not found when the server says so, with a way back', async () => {
    const fixture = TestBed.createComponent(SchemaDetail);
    fixture.componentRef.setInput('id', schemaId);
    fixture.detectChanges();

    httpMock
      .expectOne((request) => request.url === schemaUrl && !request.headers.has('Accept'))
      .flush('boom', { status: 404, statusText: 'Not Found' });
    httpMock.expectOne(effectiveShaclUrl).flush('boom', { status: 404, statusText: 'Not Found' });
    answerDraft();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(root(fixture).textContent).toContain('Schema not found');
  });

  it('shows the draft of a schema that was never released, rather than "not found"', async () => {
    const fixture = TestBed.createComponent(SchemaDetail);
    fixture.componentRef.setInput('id', schemaId);
    fixture.detectChanges();

    httpMock
      .expectOne((request) => request.url === schemaUrl && !request.headers.has('Accept'))
      .flush('boom', { status: 404, statusText: 'Not Found' });
    httpMock.expectOne(effectiveShaclUrl).flush('boom', { status: 404, statusText: 'Not Found' });
    answerDraft({
      schema_id: schemaId,
      label: 'Unreleased thing',
      abstract_schema: false,
      extend_schema_ids: [],
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    });
    await fixture.whenStable();
    fixture.detectChanges();

    const text = root(fixture).textContent ?? '';
    expect(text).toContain('Unreleased thing');
    expect(text).toContain('not released');
    expect(text).not.toContain('Schema not found');
    expect(root(fixture).querySelector(`a[href="/schemas/${schemaId}/draft"]`)).not.toBeNull();
    expect(root(fixture).querySelector('a[href="/schemas/drafts"]')).not.toBeNull();
  });

  it('shows the message the previous page left, once', async () => {
    TestBed.inject(FlashMessageService).show('Draft opened. Nothing is released yet.');
    const fixture = await open();

    expect(root(fixture).textContent).toContain('Draft opened');
  });

  it('shows no notice on an ordinary visit', async () => {
    const fixture = await open();

    expect(root(fixture).textContent).not.toContain('Draft opened');
  });
});
