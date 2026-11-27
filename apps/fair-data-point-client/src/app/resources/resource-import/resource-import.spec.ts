import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { testConfig } from '../../../testing/test-config';
import { IMPORT_HANDOVER_STATE } from '../resource-create/create-mode';
import { ResourceImport } from './resource-import';
import type { ImportPlan, PlannedRecord } from './resource-import.model';
import { ResourceImportService } from './resource-import.service';

const importUrl = `${testConfig.apiBaseUrl}/api/resources/import`;
const DCAT = 'http://www.w3.org/ns/dcat#';
const SCHEMA = '11111111-1111-1111-1111-111111111111';
const TICK = 0;

function record(key: string, title: string, status: PlannedRecord['status']): PlannedRecord {
  const conforms = status === 'ready';
  return {
    key,
    iri: key,
    title,
    description: null,
    types: [`${DCAT}Dataset`],
    status,
    existing: null,
    checks: [
      {
        schema_id: SCHEMA,
        label: 'Dataset schema',
        conforms,
        violation_count: conforms ? 0 : 1,
        report: {
          conforms,
          violations: conforms
            ? []
            : [
                {
                  focus_node: key,
                  result_path: 'http://purl.org/dc/terms/title',
                  message: 'MinCount(1) not satisfied',
                },
              ],
        },
      },
    ],
    parts: [{ class: 'http://xmlns.com/foaf/0.1/Agent', count: 2 }],
    shared_parts: 1,
  };
}

const plan: ImportPlan = {
  records: [
    record('http://example.org/a', 'First dataset', 'ready'),
    record('http://example.org/b', 'Second dataset', 'invalid'),
  ],
  unused_parts: [{ class: 'http://www.w3.org/2004/02/skos/core#Concept', count: 1 }],
};

describe('ResourceImport', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<ResourceImport>>;
  let httpMock: HttpTestingController;

  const element = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const text = (): string => element().textContent.replace(/\s+/g, ' ');

  async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, TICK));
    fixture.detectChanges();
  }

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ResourceImport);
    fixture.detectChanges();
    await settle();
  });

  afterEach(() => {
    httpMock.verify();
  });

  async function reviewThePlan(): Promise<void> {
    const reading = TestBed.inject(ResourceImportService).readTurtle('ex:a ex:b ex:c .', 'two.ttl');
    httpMock.expectOne(`${importUrl}/preview`).flush(plan);
    await reading;
    await settle();
  }

  it('starts by asking for a file, and nothing is saved by choosing one', () => {
    expect(text()).toContain('Choose a Turtle file');
    expect(text()).toContain('nothing is saved until you say so');
  });

  it('lists each record with where it stands, and chooses the ready ones', async () => {
    await reviewThePlan();

    expect(text()).toContain('two.ttl holds 2 records');
    expect(text()).toContain('First dataset');
    expect(text()).toContain('Second dataset');
    expect(text()).toContain('Ready');
    expect(text()).toContain('Does not meet Dataset schema');
    expect(text()).toContain('1 of 2 records will be imported');
    const boxes = element().querySelectorAll<HTMLInputElement>('input[type=checkbox]');
    expect([...boxes].map((box) => box.checked)).toEqual([true, false]);
  });

  it('says in plain words what a record does not meet, and what comes with it', async () => {
    await reviewThePlan();

    expect(text()).toContain('Title is required: add a value.');
    expect(text()).toContain('2 × Agent');
    expect(text()).toContain('1 part is shared with other records and copied into each');
    expect(text()).toContain('Left out because no record uses them: 1 × Concept');
  });

  it('names the count on the button and follows the choice', async () => {
    await reviewThePlan();
    const buttons = [...element().querySelectorAll('button')];
    expect(buttons.some((button) => button.textContent.trim() === 'Import 1 record')).toBe(true);

    const second = element().querySelectorAll<HTMLInputElement>('input[type=checkbox]')[1];
    second?.click();
    fixture.detectChanges();

    expect(text()).toContain('2 of 2 records will be imported (2 as drafts)');
    expect(text()).toContain('It will be created as a draft, with the problems below.');
  });
});

describe('ResourceImport arriving at the page', () => {
  let httpMock: HttpTestingController;
  let service: ResourceImportService;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    httpMock = TestBed.inject(HttpTestingController);
    service = TestBed.inject(ResourceImportService);
    const reading = service.readTurtle('ex:a ex:b ex:c .', 'kept.ttl');
    httpMock.expectOne(`${importUrl}/preview`).flush(plan);
    await reading;
  });

  /** Opens the page as a navigation of this kind has just brought the person to it. */
  function arriveBy(navigation: { trigger: string; state?: Record<string, unknown> } | null): void {
    jest
      .spyOn(TestBed.inject(Router), 'currentNavigation')
      .mockReturnValue(
        navigation === null
          ? null
          : ({ trigger: navigation.trigger, extras: { state: navigation.state } } as never),
      );
    TestBed.createComponent(ResourceImport).detectChanges();
  }

  it('starts over on a fresh visit', () => {
    arriveBy({ trigger: 'imperative' });
    expect(service.step()).toBe('file');
    expect(service.plan()).toBeNull();
  });

  it('keeps what the person had when they come back with the back button', () => {
    arriveBy({ trigger: 'popstate' });
    expect(service.step()).toBe('review');
    expect(service.fileName()).toBe('kept.ttl');
  });

  it('keeps what the form has just read when it hands the text over', () => {
    arriveBy({ trigger: 'imperative', state: { [IMPORT_HANDOVER_STATE]: true } });
    expect(service.step()).toBe('review');
  });
});
