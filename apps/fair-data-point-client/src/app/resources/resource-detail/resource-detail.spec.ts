import Keycloak from 'keycloak-js';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { RdfMediaType } from '../../core/rdf-media-type';
import type { ResourceSummary } from '../resource.model';
import { ResourceDetail } from './resource-detail';

const schemaId = '11111111-1111-1111-1111-111111111111';
const otherSchemaId = '33333333-3333-3333-3333-333333333333';
const resourceId = '22222222-2222-2222-2222-222222222222';
const apiUrl = environment.apiBaseUrl;
const resourceUrl = `${apiUrl}/api/resources/${resourceId}`;
const meUrl = `${apiUrl}/api/me`;
const schemasUrl = `${apiUrl}/api/metadata-schemas`;
const schemaUrl = `${schemasUrl}/${schemaId}`;

const SHACL = `
  @prefix sh: <http://www.w3.org/ns/shacl#> .
  @prefix dct: <http://purl.org/dc/terms/> .
  <urn:shape> a sh:NodeShape ; sh:targetClass <http://www.w3.org/ns/dcat#Dataset> ;
    sh:property [ sh:path dct:identifier ; sh:name "Identifier" ] .
`;

const TURTLE = `
  @prefix dct: <http://purl.org/dc/terms/> .
  <https://example.org/dataset> a <http://www.w3.org/ns/dcat#Dataset> ;
    dct:title "COVID cohort" ; dct:identifier "HRI-1" .
`;

function summary(overrides: Partial<ResourceSummary> = {}): ResourceSummary {
  return {
    id: resourceId,
    owned_by_me: true,
    owner_name: 'alice',
    state: 'published',
    title: 'COVID cohort',
    description: null,
    types: ['http://www.w3.org/ns/dcat#Dataset'],
    match_snippet: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
    schema_links: [
      {
        schema_id: schemaId,
        metadata_schema_version_id: 'v1',
        version: '1.0.0',
        label: 'Thing',
        outdated: false,
      },
    ],
    ...overrides,
  };
}

function schemaSummary(version = '1.0.0') {
  return {
    id: schemaId,
    label: 'Thing',
    version,
    target_classes: ['http://www.w3.org/ns/dcat#Dataset'],
    abstract_schema: false,
    created_at: '2026-01-01T00:00:00Z',
    resource_count: 1,
  };
}

describe('ResourceDetail', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ResourceDetail],
      providers: [
        // Signed in: who the person is comes from `GET /me`, which these specs answer.
        { provide: Keycloak, useValue: { authenticated: true } },
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  /** Lets effects run and renders, the way a real change-detection tick would. */
  async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
    await Promise.resolve();
    fixture.detectChanges();
  }

  function flushSummary(overrides: Partial<ResourceSummary> = {}): void {
    httpMock
      .expectOne((request) => request.url === resourceUrl && !request.headers.has('Accept'))
      .flush(summary(overrides));
  }

  function flushRdfDocument(turtle = TURTLE): void {
    httpMock
      .expectOne(
        (request) =>
          request.url === resourceUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush(turtle);
  }

  function flushMe(sub: string, roles: string[] = []): void {
    httpMock.expectOne(meUrl).flush({ sub, preferred_username: sub, email: null, roles });
  }

  /** What the overview reads against the first linked schema: its summary and its SHACL. */
  async function flushOverviewSchema(fixture: ComponentFixture<unknown>): Promise<void> {
    await settle(fixture);
    httpMock.expectOne(schemaUrl).flush(schemaSummary());
    httpMock.expectOne(`${schemaUrl}/effective-shacl`).flush(SHACL);
    await settle(fixture);
  }

  /**
   * Answers every request for the linked schema at once: after a reload both the overview and the
   * schema link on the Schemas tab ask for it again, and which asks first is not the point.
   */
  function flushSchemaLookups(): void {
    // The reload re-renders the Schemas tab, so its picker searches afresh as well.
    for (const request of httpMock.match(
      (candidate) => candidate.url === schemasUrl && candidate.params.get('page_size') === '10',
    )) {
      request.flush({ items: [], total: 0, page: 1, page_size: 10 });
    }
    for (const request of httpMock.match(schemaUrl)) {
      request.flush(schemaSummary());
    }
    for (const request of httpMock.match(`${schemaUrl}/effective-shacl`)) {
      request.flush(SHACL);
    }
  }

  /** The schema picker's own search (one short page), and the name lookup for a chosen schema. */
  async function flushPicker(fixture: ComponentFixture<unknown>, items: object[]): Promise<void> {
    await settle(fixture);
    httpMock
      .expectOne(
        (request) =>
          request.url === schemasUrl &&
          request.params.get('page_size') === '10' &&
          !request.params.has('ids'),
      )
      .flush({ items, total: items.length, page: 1, page_size: 10 });
    await settle(fixture);
  }

  function pickerButton(fixture: ComponentFixture<unknown>, name: string): HTMLButtonElement {
    const button = (
      Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
      ) as HTMLButtonElement[]
    ).find((candidate) => candidate.textContent?.trim() === name);
    if (button === undefined) {
      throw new Error(`No button named "${name}"`);
    }
    return button;
  }

  /** Chooses `name` in the picker; the picker then asks for the chosen schema's name by id. */
  async function pickSchema(fixture: ComponentFixture<unknown>, name: string): Promise<void> {
    pickerButton(fixture, name).click();
    fixture.detectChanges();
    await settle(fixture);
    for (const request of httpMock.match(
      (candidate) => candidate.url === schemasUrl && candidate.params.has('ids'),
    )) {
      request.flush({
        items: [{ ...schemaSummary('2.0.0'), id: otherSchemaId, label: 'Other' }],
        total: 1,
        page: 1,
        page_size: 100,
      });
    }
    await settle(fixture);
  }

  /** Creates the page and answers everything it asks for on opening. */
  async function open(
    ownedByMe = true,
    me: { sub: string; roles?: string[] } = { sub: 'alice' },
    overrides: Partial<ResourceSummary> = {},
  ): Promise<ComponentFixture<ResourceDetail>> {
    const fixture = TestBed.createComponent(ResourceDetail);
    fixture.componentRef.setInput('id', resourceId);
    fixture.detectChanges();

    flushSummary({ owned_by_me: ownedByMe, ...overrides });
    flushRdfDocument();
    flushMe(me.sub, me.roles);
    if ((overrides.schema_links ?? summary().schema_links).length > 0) {
      await flushOverviewSchema(fixture);
    } else {
      await settle(fixture);
    }
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  function text(fixture: ComponentFixture<unknown>): string {
    return (fixture.nativeElement as HTMLElement).textContent ?? '';
  }

  function openTab(fixture: ComponentFixture<unknown>, label: RegExp): void {
    const tab = (
      Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll('[role="tab"]'),
      ) as HTMLElement[]
    ).find((candidate) => label.test(candidate.textContent?.trim() ?? ''));
    tab?.click();
    fixture.detectChanges();
  }

  it('is headed by the title, with its type and the schema it conforms to', async () => {
    const fixture = await open();

    expect(fixture.nativeElement.querySelector('h1').textContent).toBe('COVID cohort');
    expect(text(fixture)).toContain('Dataset');
    expect(text(fixture)).not.toContain('dcat#');
    expect(text(fixture)).toContain('Conforms to Thing v1.0.0');
  });

  it("shows the overview by the schema's names, not the raw document", async () => {
    const fixture = await open();

    const labels = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('fdp-resource-overview dt'),
      (term) => term.textContent,
    );
    expect(labels).toEqual(['Identifier', 'title']);
    expect(text(fixture)).toContain('HRI-1');
    expect(fixture.nativeElement.querySelector('pre')).toBeNull();
  });

  it('summarises the overview without a schema when the resource has none', async () => {
    const fixture = await open('alice', { sub: 'alice' }, { schema_links: [] });

    expect(text(fixture)).toContain('Not linked to a schema');
    expect(text(fixture)).toContain('HRI-1');
  });

  it('names a resource with no title "Untitled resource", never by its id in the heading', async () => {
    const fixture = await open('alice', { sub: 'alice' }, { title: null });

    expect(fixture.nativeElement.querySelector('h1').textContent).toBe('Untitled resource');
  });

  it('shows the negotiated RDF document on the RDF tab', async () => {
    const fixture = await open();

    openTab(fixture, /^RDF$/);

    expect(fixture.nativeElement.querySelector('pre').textContent).toContain('dcat#Dataset');
  });

  it('renders an empty RDF document instead of hanging on "Loading RDF document…"', async () => {
    const fixture = TestBed.createComponent(ResourceDetail);
    fixture.componentRef.setInput('id', resourceId);
    fixture.detectChanges();
    flushSummary({ schema_links: [] });
    flushRdfDocument('');
    flushMe('alice');
    await settle(fixture);
    await fixture.whenStable();
    fixture.detectChanges();

    openTab(fixture, /^RDF$/);

    expect(text(fixture)).not.toContain('Loading RDF document');
    expect(fixture.nativeElement.querySelector('pre')).toBeTruthy();
  });

  it('says so, and points at the RDF tab, when the content cannot be summarised', async () => {
    const fixture = TestBed.createComponent(ResourceDetail);
    fixture.componentRef.setInput('id', resourceId);
    fixture.detectChanges();
    flushSummary({ schema_links: [] });
    flushRdfDocument('');
    flushMe('alice');
    await settle(fixture);
    await fixture.whenStable();
    fixture.detectChanges();

    expect(text(fixture)).toContain('could not be summarised');
  });

  describe('the Edit link', () => {
    const editLink = (fixture: ComponentFixture<unknown>) =>
      (fixture.nativeElement as HTMLElement).querySelector(
        `a[href="/resources/${resourceId}/edit"]`,
      );

    it('is shown to the resource owner', async () => {
      expect(editLink(await open(true, { sub: 'the-owner' }))).toBeTruthy();
    });

    it('is shown to an admin who does not own the resource', async () => {
      expect(editLink(await open(false, { sub: 'an-admin', roles: ['admin'] }))).toBeTruthy();
    });

    it('is hidden from a non-owner, non-admin', async () => {
      expect(editLink(await open(false, { sub: 'a-regular-user' }))).toBeFalsy();
    });
  });

  describe('the newer-version badge', () => {
    const badgeText = 'a newer version is out';
    const link = (outdated: boolean) => ({
      schema_id: schemaId,
      metadata_schema_version_id: 'v1',
      version: '1.0.0',
      label: 'Thing',
      outdated,
    });

    it('is shown next to a schema whose newer version is out', async () => {
      const fixture = await open(true, { sub: 'alice' }, { schema_links: [link(true)] });

      expect(text(fixture)).toContain(badgeText);
    });

    it('is not shown otherwise', async () => {
      const fixture = await open(true, { sub: 'alice' }, { schema_links: [link(false)] });

      expect(text(fixture)).not.toContain(badgeText);
    });
  });

  describe('the Schemas tab', () => {
    it('counts the linked schemas in its label', async () => {
      const fixture = await open();

      expect(text(fixture)).toContain('Schemas (1)');
    });

    it('shows the schemas the resource is already linked to as taken, and links the chosen other one', async () => {
      const fixture = await open();
      openTab(fixture, /Schemas/);
      await settle(fixture);

      // The linked schema's own "is there a newer version" lookup, and the picker's search.
      httpMock.expectOne(schemaUrl).flush(schemaSummary());
      await flushPicker(fixture, [
        schemaSummary(),
        { ...schemaSummary('2.0.0'), id: otherSchemaId, label: 'Other' },
      ]);

      expect(pickerButton(fixture, 'Thing v1.0.0').disabled).toBe(true);
      expect(pickerButton(fixture, 'Other v2.0.0').disabled).toBe(false);

      await pickSchema(fixture, 'Other v2.0.0');
      pickerButton(fixture, 'Link').click();

      httpMock
        .expectOne(`${apiUrl}/api/resources/${resourceId}/schema-links/${otherSchemaId}`)
        .flush(null, { status: 201, statusText: 'Created' });
      await settle(fixture);
      // The resource reloads to show the new link.
      flushSummary();
      await settle(fixture);
      flushSchemaLookups();
      await settle(fixture);
    });

    it('says why when the resource does not conform to the chosen schema', async () => {
      const fixture = await open();
      openTab(fixture, /Schemas/);
      await settle(fixture);
      httpMock.expectOne(schemaUrl).flush(schemaSummary());
      await flushPicker(fixture, [
        { ...schemaSummary('2.0.0'), id: otherSchemaId, label: 'Other' },
      ]);

      await pickSchema(fixture, 'Other v2.0.0');
      pickerButton(fixture, 'Link').click();
      httpMock
        .expectOne(`${apiUrl}/api/resources/${resourceId}/schema-links/${otherSchemaId}`)
        .flush(
          {
            conforms: false,
            violations: [
              {
                focus_node: 'urn:x',
                result_path: 'http://purl.org/dc/terms/contactPoint',
                message: 'MinCount(1) not satisfied',
              },
            ],
          },
          { status: 422, statusText: 'Unprocessable Entity' },
        );
      await settle(fixture);

      expect(text(fixture)).toContain('does not match that schema yet');
      expect(text(fixture)).toContain('Contact point is required: add a value.');
    });

    it("reloads the resource once a schema link's upgrade lands", async () => {
      const fixture = await open();
      openTab(fixture, /Schemas/);
      await settle(fixture);

      // A newer version than the link's, so the link offers an "Upgrade" button.
      httpMock.expectOne(schemaUrl).flush(schemaSummary('2.0.0'));
      await flushPicker(fixture, []);
      httpMock
        .expectOne(
          (request) =>
            request.url === `${apiUrl}/api/resources/validate` &&
            request.params.get('schema_ids') === schemaId,
        )
        .flush([
          { schema_id: schemaId, conforms: true, report: { conforms: true, violations: [] } },
        ]);
      await fixture.whenStable();
      fixture.detectChanges();

      (
        Array.from(
          (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
        ) as HTMLButtonElement[]
      )
        .find((button) => button.textContent?.includes('Upgrade'))
        ?.click();
      httpMock
        .expectOne(`${apiUrl}/api/resources/${resourceId}/schema-links/${schemaId}`)
        .flush(null, { status: 201, statusText: 'Created' });
      await settle(fixture);

      // The reloaded summary carries a new `schema_links` array, so everything reading the link
      // asks again: the overview's schema, and the link's own latest-version lookup.
      flushSummary();
      await settle(fixture);
      flushSchemaLookups();
      await fixture.whenStable();
    });
  });

  it('says the resource is not found when the server says so, with a way back', async () => {
    const fixture = TestBed.createComponent(ResourceDetail);
    fixture.componentRef.setInput('id', resourceId);
    fixture.detectChanges();

    httpMock
      .expectOne((request) => request.url === resourceUrl && !request.headers.has('Accept'))
      .flush('boom', { status: 404, statusText: 'Not Found' });
    httpMock
      .expectOne(
        (request) =>
          request.url === resourceUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush('boom', { status: 404, statusText: 'Not Found' });
    flushMe('someone');

    await fixture.whenStable();
    fixture.detectChanges();

    expect(text(fixture)).toContain('Resource not found');
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('a[href="/resources"]'),
    ).not.toBeNull();
    expect(text(fixture)).not.toContain('Try again');
  });

  it('offers to try again when loading fails for another reason', async () => {
    const fixture = TestBed.createComponent(ResourceDetail);
    fixture.componentRef.setInput('id', resourceId);
    fixture.detectChanges();

    httpMock
      .expectOne((request) => request.url === resourceUrl && !request.headers.has('Accept'))
      .flush('boom', { status: 500, statusText: 'Server Error' });
    httpMock
      .expectOne(
        (request) =>
          request.url === resourceUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush('boom', { status: 500, statusText: 'Server Error' });
    flushMe('someone');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(text(fixture)).toContain('could not be loaded');
    const buttons = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button'));
    expect(buttons.some((button) => button.textContent?.trim() === 'Try again')).toBe(true);
  });
});
