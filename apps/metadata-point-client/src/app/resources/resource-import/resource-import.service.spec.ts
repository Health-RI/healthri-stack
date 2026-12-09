import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { firstValueFrom } from 'rxjs';
import { RdfMediaType } from '../../core/rdf-media-type';
import { testConfig } from '../../../testing/test-config';
import type { ImportPlan, PlannedRecord } from './resource-import.model';
import {
  IMPORT_FAILED_MESSAGE,
  RecordStatuses,
  ResourceImportService,
} from './resource-import.service';

const importUrl = `${testConfig.apiBaseUrl}/api/resources/import`;
const DCAT = 'http://www.w3.org/ns/dcat#';
const DATASET_SCHEMA = '11111111-1111-1111-1111-111111111111';
const SERVICE_SCHEMA = '22222222-2222-2222-2222-222222222222';
const BATCH = '33333333-3333-3333-3333-333333333333';
const HTTP_BAD_REQUEST = 400;
const HTTP_SERVER_ERROR = 500;

function record(
  key: string,
  status: PlannedRecord['status'],
  overrides: Partial<PlannedRecord> = {},
): PlannedRecord {
  return {
    key,
    iri: key,
    title: `Title of ${key}`,
    description: null,
    types: [`${DCAT}Dataset`],
    status,
    existing: null,
    checks: [
      {
        schema_id: DATASET_SCHEMA,
        label: 'Dataset schema',
        conforms: status === RecordStatuses.ready,
        violation_count: 0,
        report: { conforms: status === RecordStatuses.ready, violations: [] },
      },
    ],
    parts: [],
    shared_parts: 0,
    ...overrides,
  };
}

const plan: ImportPlan = {
  records: [
    record('http://example.org/ready', 'ready'),
    record('http://example.org/invalid', 'invalid'),
    record('http://example.org/untyped', 'no_schema', { checks: [] }),
    record('http://example.org/existing', 'already_exists', {
      existing: { id: '44444444-4444-4444-4444-444444444444', title: 'Already there' },
    }),
    record('http://example.org/service', 'ready', {
      types: [`${DCAT}DataService`],
      checks: [
        {
          schema_id: SERVICE_SCHEMA,
          label: 'Service schema',
          conforms: true,
          violation_count: 0,
          report: { conforms: true, violations: [] },
        },
      ],
    }),
  ],
  unused_parts: [],
};

describe('ResourceImportService', () => {
  let service: ResourceImportService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(ResourceImportService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  /** Reads `turtle`, answers the preview with `body`, and waits for the service to settle. */
  async function read(body: ImportPlan = plan, turtle = '@prefix ex: <urn:x:> .'): Promise<void> {
    const reading = service.readTurtle(turtle, 'file.ttl');
    const request = httpMock.expectOne(`${importUrl}/preview`);
    request.flush(body);
    await reading;
  }

  describe('reading a file', () => {
    it('sends the file as Turtle and goes to the review with every ready record chosen', async () => {
      const reading = service.readTurtle('ex:a ex:b ex:c .', 'file.ttl');
      const request = httpMock.expectOne(`${importUrl}/preview`);
      expect(request.request.method).toBe('POST');
      expect(request.request.headers.get('Content-Type')).toBe(RdfMediaType.turtle);
      expect(request.request.body).toBe('ex:a ex:b ex:c .');
      request.flush(plan);
      await reading;

      expect(service.step()).toBe('review');
      expect(service.fileName()).toBe('file.ttl');
      expect(service.selected().map((chosen) => chosen.key)).toEqual([
        'http://example.org/ready',
        'http://example.org/service',
      ]);
    });

    it("stays on the file step and shows the server's own words when the file is refused", async () => {
      const reading = service.readTurtle('not turtle', null);
      httpMock.expectOne(`${importUrl}/preview`).flush(
        { error: 'this is not valid Turtle: 1:5 unexpected token' },
        {
          status: HTTP_BAD_REQUEST,
          statusText: 'Bad Request',
        },
      );
      await reading;

      expect(service.step()).toBe('file');
      expect(service.error()).toBe('this is not valid Turtle: 1:5 unexpected token');
      expect(service.busy()).toBe(false);
    });

    it("does not repeat a server failure's detail, which says nothing a person can use", async () => {
      const reading = service.readTurtle('ex:a ex:b ex:c .', null);
      httpMock.expectOne(`${importUrl}/preview`).flush(
        { error: 'internal server error' },
        {
          status: HTTP_SERVER_ERROR,
          statusText: 'Server Error',
        },
      );
      await reading;

      expect(service.error()).toBe(IMPORT_FAILED_MESSAGE);
    });
  });

  describe('choosing records', () => {
    beforeEach(async () => {
      await read();
    });

    it('counts the records by where they stand', () => {
      expect(service.tally()).toEqual({ ready: 2, needsAttention: 2, alreadyExists: 1 });
    });

    it('toggles a record, and can choose one that does not conform or has no schema', () => {
      const [, invalid, untyped] = service.records();
      service.toggle(invalid as PlannedRecord);
      service.toggle(untyped as PlannedRecord);
      expect(service.selected()).toHaveLength(4);

      service.toggle(invalid as PlannedRecord);
      expect(service.isChosen(invalid as PlannedRecord)).toBe(false);
    });

    it('never chooses a record a published record already describes', () => {
      const existing = service.records()[3] as PlannedRecord;
      expect(service.canChoose(existing)).toBe(false);
      service.toggle(existing);
      expect(service.isChosen(existing)).toBe(false);
    });

    it('says what will become of the chosen records: invalid ones are always drafts', () => {
      service.toggle(service.records()[1] as PlannedRecord);
      expect(service.savedAs()).toEqual({ drafts: 3, published: 0 });

      service.publish.set(true);
      expect(service.savedAs()).toEqual({ drafts: 1, published: 2 });
    });

    it("labels a record's types in words a person uses", () => {
      expect(service.typeLabels(service.records()[0] as PlannedRecord)).toBe('Dataset');
    });
  });

  describe('importing', () => {
    beforeEach(async () => {
      await read(plan, 'the file text');
      service.toggle(service.records()[1] as PlannedRecord);
    });

    it('asks for the chosen records only, each checked against the schemas it was matched to', () => {
      expect(service.request()).toEqual({
        turtle: 'the file text',
        state: 'draft',
        records: [
          { key: 'http://example.org/ready', schema_ids: [DATASET_SCHEMA], anyway: false },
          { key: 'http://example.org/invalid', schema_ids: [DATASET_SCHEMA], anyway: true },
          { key: 'http://example.org/service', schema_ids: [SERVICE_SCHEMA], anyway: false },
        ],
      });
    });

    it('asks for publishing when the person chose it', () => {
      service.publish.set(true);
      expect(service.request().state).toBe('published');
    });

    it('goes to the result and counts the drafts that were created', async () => {
      const importing = service.importSelected();
      const request = httpMock.expectOne(importUrl);
      expect(request.request.method).toBe('POST');
      request.flush({
        batch_id: BATCH,
        outcomes: [
          { key: 'a', title: 'A', outcome: 'created', id: 'x', state: 'draft', message: null },
          { key: 'b', title: 'B', outcome: 'created', id: 'y', state: 'published', message: null },
          { key: 'c', title: 'C', outcome: 'invalid', id: null, state: null, message: 'no' },
        ],
      });
      await importing;

      expect(service.step()).toBe('done');
      expect(service.createdDrafts()).toBe(1);
    });

    it('stays on the review, with the choices kept, when the import is refused', async () => {
      const importing = service.importSelected();
      httpMock
        .expectOne(importUrl)
        .flush(
          { error: 'at most 200 records can be imported at once' },
          { status: HTTP_BAD_REQUEST, statusText: 'Bad Request' },
        );
      await importing;

      expect(service.step()).toBe('review');
      expect(service.error()).toBe('at most 200 records can be imported at once');
      expect(service.selected()).toHaveLength(3);
    });

    it('sends nothing when no record is chosen', async () => {
      for (const chosen of service.selected()) {
        service.toggle(chosen);
      }
      await service.importSelected();
      httpMock.expectNone(importUrl);
    });

    it('discards the batch it made and says how much stayed', async () => {
      const importing = service.importSelected();
      httpMock.expectOne(importUrl).flush({ batch_id: BATCH, outcomes: [] });
      await importing;

      const discarding = service.discard();
      const request = httpMock.expectOne(`${importUrl}/${BATCH}`);
      expect(request.request.method).toBe('DELETE');
      request.flush({ deleted: 2, kept: 1 });
      await discarding;

      expect(service.discarded()).toEqual({ deleted: 2, kept: 1 });
    });
  });

  describe('counting records in text', () => {
    it('asks the server for the count and gives the number back', async () => {
      const counted = firstValueFrom(service.recordCount('ex:a a ex:T .'));
      const request = httpMock.expectOne(`${importUrl}/outline`);
      expect(request.request.method).toBe('POST');
      expect(request.request.headers.get('Content-Type')).toBe(RdfMediaType.turtle);
      expect(request.request.body).toBe('ex:a a ex:T .');
      request.flush({ record_count: 4 });

      expect(await counted).toBe(4);
    });

    it('gives null, not an error, for text that is not Turtle yet', async () => {
      const counted = firstValueFrom(service.recordCount('ex:a ex:b'));
      httpMock
        .expectOne(`${importUrl}/outline`)
        .flush({ error: 'not Turtle' }, { status: HTTP_BAD_REQUEST, statusText: 'Bad Request' });

      expect(await counted).toBeNull();
    });

    it('reads text from the form as if it were a file with no name', async () => {
      const starting = service.startFromText('ex:a a ex:T .');
      httpMock.expectOne(`${importUrl}/preview`).flush(plan);
      await starting;

      expect(service.step()).toBe('review');
      expect(service.fileName()).toBeNull();
    });
  });

  describe('counting records in text', () => {
    it('asks the server for the count and gives the number back', async () => {
      const counted = firstValueFrom(service.recordCount('ex:a a ex:T .'));
      const request = httpMock.expectOne(`${importUrl}/outline`);
      expect(request.request.method).toBe('POST');
      expect(request.request.headers.get('Content-Type')).toBe(RdfMediaType.turtle);
      expect(request.request.body).toBe('ex:a a ex:T .');
      request.flush({ record_count: 4 });

      expect(await counted).toBe(4);
    });

    it('gives null, not an error, for text that is not Turtle yet', async () => {
      const counted = firstValueFrom(service.recordCount('ex:a ex:b'));
      httpMock
        .expectOne(`${importUrl}/outline`)
        .flush({ error: 'not Turtle' }, { status: HTTP_BAD_REQUEST, statusText: 'Bad Request' });

      expect(await counted).toBeNull();
    });

    it('reads text from the form as if it were a file with no name', async () => {
      const starting = service.startFromText('ex:a a ex:T .');
      httpMock.expectOne(`${importUrl}/preview`).flush(plan);
      await starting;

      expect(service.step()).toBe('review');
      expect(service.fileName()).toBeNull();
    });
  });

  describe('starting over', () => {
    it('forgets the file, the plan and every choice', async () => {
      await read();
      service.publish.set(true);

      service.reset();

      expect(service.step()).toBe('file');
      expect(service.plan()).toBeNull();
      expect(service.selected()).toEqual([]);
      expect(service.publish()).toBe(false);
    });

    it('goes back to the review only when there is one to go back to', async () => {
      service.backToReview();
      expect(service.step()).toBe('file');

      await read();
      service.chooseAnotherFile();
      service.backToReview();
      expect(service.step()).toBe('file');
    });
  });
});
