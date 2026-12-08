import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { testConfig } from '../../../testing/test-config';
import {
  CREATE_MODE_PARAM,
  CreateMode,
  IMPORT_HANDOVER_STATE,
} from '../resource-create/create-mode';
import { ResourceImportService } from '../resource-import/resource-import.service';
import { MultiRecordHint } from './multi-record-hint';

const outlineUrl = `${testConfig.apiBaseUrl}/api/resources/import/outline`;
const previewUrl = `${testConfig.apiBaseUrl}/api/resources/import/preview`;
const DEBOUNCE_MS = 600;
const HTTP_BAD_REQUEST = 400;

describe('MultiRecordHint', () => {
  let fixture: ComponentFixture<MultiRecordHint>;
  let httpMock: HttpTestingController;

  const text = (): string =>
    (fixture.nativeElement as HTMLElement).textContent.replace(/\s+/g, ' ');

  async function settle(): Promise<void> {
    await Promise.resolve();
    fixture.detectChanges();
  }

  async function type(turtle: string): Promise<void> {
    fixture.componentRef.setInput('turtle', turtle);
    fixture.detectChanges();
    jest.advanceTimersByTime(DEBOUNCE_MS);
    await settle();
  }

  /** Types `turtle`, waits out the pause, and answers the server's count with `body`. */
  async function typeAndCount(turtle: string, body: unknown, status = 200): Promise<void> {
    await type(turtle);
    httpMock.expectOne(outlineUrl).flush(body, { status, statusText: 'x' });
    await settle();
  }

  beforeEach(() => {
    jest.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(MultiRecordHint);
  });

  afterEach(() => {
    httpMock.verify();
    jest.useRealTimers();
  });

  it('says nothing for one record', async () => {
    await typeAndCount('ex:a a ex:T .', { record_count: 1 });
    expect(text()).toBe('');
  });

  it('says how many records the text holds when it is several, and offers the import', async () => {
    await typeAndCount('ex:a a ex:T . ex:b a ex:T .', { record_count: 3 });
    expect(text()).toContain('This holds 3 records');
    expect(text()).toContain('Review them as an import');
  });

  it('says nothing, and asks nothing, while the box is empty', async () => {
    await type('   ');
    httpMock.expectNone(outlineUrl);
    expect(text()).toBe('');
  });

  it('says nothing for text that is not Turtle yet', async () => {
    await typeAndCount('ex:a ex:b', { error: 'This file is not valid Turtle' }, HTTP_BAD_REQUEST);
    expect(text()).toBe('');
  });

  it('asks only once the typing has paused', async () => {
    fixture.componentRef.setInput('turtle', 'a');
    fixture.detectChanges();
    jest.advanceTimersByTime(DEBOUNCE_MS - 1);
    fixture.componentRef.setInput('turtle', 'ab');
    fixture.detectChanges();
    jest.advanceTimersByTime(DEBOUNCE_MS - 1);
    await settle();
    httpMock.expectNone(outlineUrl);

    jest.advanceTimersByTime(1);
    await settle();
    httpMock.expectOne(outlineUrl).flush({ record_count: 1 });
    await settle();
  });

  it('hands the text to the import and opens it', async () => {
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await typeAndCount('ex:a a ex:T . ex:b a ex:T .', { record_count: 2 });

    (fixture.nativeElement as HTMLElement).querySelector('button')?.click();
    await settle();
    const preview = httpMock.expectOne(previewUrl);
    expect(preview.request.body).toBe('ex:a a ex:T . ex:b a ex:T .');
    preview.flush({ records: [], unused_parts: [] });
    await settle();
    await settle();

    expect(TestBed.inject(ResourceImportService).step()).toBe('review');
    expect(navigate).toHaveBeenCalledWith(['/resources/create'], {
      queryParams: { [CREATE_MODE_PARAM]: CreateMode.import },
      state: { [IMPORT_HANDOVER_STATE]: true },
    });
  });
});
