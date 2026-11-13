import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import type { MetadataSchemaPage, MetadataSchemaSummary } from '../../schemas/schema.model';
import { SchemaPicker } from './schema-picker';

const schemasUrl = `${environment.apiBaseUrl}/api/metadata-schemas`;
const isSearch = (request: { url: string; params: { has(name: string): boolean } }): boolean =>
  request.url === schemasUrl && !request.params.has('ids');
const isLookup = (request: { url: string; params: { has(name: string): boolean } }): boolean =>
  request.url === schemasUrl && request.params.has('ids');

const SEARCH_DEBOUNCE_MS = 250;
const MATCHES_SHOWN = 10;

const dataset = schema('11111111-1111-1111-1111-111111111111', 'Dataset');
const catalog = schema('22222222-2222-2222-2222-222222222222', 'Catalog');

function schema(id: string, label: string): MetadataSchemaSummary {
  return {
    id,
    label,
    version: '1.0.0',
    abstract_schema: false,
    resource_count: 0,
    created_at: '2026-01-01T00:00:00Z',
    target_classes: [],
    extend_schema_ids: [],
  };
}

function schemaPage(items: MetadataSchemaSummary[], total = items.length): MetadataSchemaPage {
  return { items, total, page: 1, page_size: MATCHES_SHOWN };
}

describe('SchemaPicker', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<SchemaPicker>>;
  let httpMock: HttpTestingController;
  let emitted: string[][];

  const element = (): HTMLElement => fixture.nativeElement as HTMLElement;

  async function settle(): Promise<void> {
    await Promise.resolve();
    fixture.detectChanges();
  }

  /** Creates the picker with these inputs set before its first request is made. */
  async function start(inputs: Record<string, unknown> = {}): Promise<void> {
    fixture = TestBed.createComponent(SchemaPicker);
    fixture.componentRef.setInput('label', 'Schema');
    for (const [name, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(name, value);
    }
    emitted = [];
    fixture.componentInstance.selectedIdsChange.subscribe((ids) => emitted.push(ids));
    fixture.detectChanges();
    await settle();
  }

  /** Answers the search request the picker has made and returns what it asked. */
  async function answerSearch(body: MetadataSchemaPage) {
    const request = httpMock.expectOne(isSearch);
    request.flush(body);
    await settle();
    return request.request;
  }

  async function answerLookup(items: MetadataSchemaSummary[]) {
    const request = httpMock.expectOne(isLookup);
    request.flush(schemaPage(items));
    await settle();
    return request.request;
  }

  async function type(text: string): Promise<void> {
    const input = element().querySelector('input');
    if (!input) {
      throw new Error('no search box');
    }
    input.value = text;
    input.dispatchEvent(new Event('input'));
    await settle();
  }

  async function waitForDebounce(): Promise<void> {
    jest.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
    await settle();
  }

  function button(name: string): HTMLButtonElement {
    const found = [...element().querySelectorAll('button')].find(
      (candidate) =>
        candidate.textContent.trim() === name || candidate.getAttribute('aria-label') === name,
    );
    if (!found) {
      throw new Error(`no button named ${name}`);
    }
    return found;
  }

  beforeEach(() => {
    jest.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
    jest.useRealTimers();
  });

  it('first asks for one short page of matches, with no search text', async () => {
    await start();

    const request = await answerSearch(schemaPage([dataset]));

    expect(request.params.has('q')).toBe(false);
    expect(request.params.get('page_size')).toBe(String(MATCHES_SHOWN));
  });

  it('asks for matches of what is typed, once typing has paused', async () => {
    await start();
    await answerSearch(schemaPage([dataset, catalog]));

    await type('cat');
    httpMock.expectNone(isSearch);
    await waitForDebounce();
    const request = await answerSearch(schemaPage([catalog]));

    expect(request.params.get('q')).toBe('cat');
    expect(element().textContent).toContain('Catalog v1.0.0');
    expect(element().textContent).not.toContain('Dataset v1.0.0');
  });

  it('asks only once for several keystrokes in a row', async () => {
    await start();
    await answerSearch(schemaPage([]));

    await type('c');
    jest.advanceTimersByTime(SEARCH_DEBOUNCE_MS / 2);
    await type('ca');
    await waitForDebounce();

    const request = await answerSearch(schemaPage([]));
    expect(request.params.get('q')).toBe('ca');
  });

  it('shows each match as a button that says whether it is chosen', async () => {
    await start({ selectedIds: [catalog.id] });
    await answerLookup([catalog]);
    await answerSearch(schemaPage([dataset, catalog]));

    expect(button('Dataset v1.0.0').getAttribute('aria-pressed')).toBe('false');
    expect(button('Catalog v1.0.0').getAttribute('aria-pressed')).toBe('true');
  });

  it('replaces the choice with the one clicked in single mode', async () => {
    await start({ selectedIds: [catalog.id] });
    await answerLookup([catalog]);
    await answerSearch(schemaPage([dataset, catalog]));

    button('Dataset v1.0.0').click();

    expect(emitted).toEqual([[dataset.id]]);
  });

  it('offers a button that clears the choice when a none label is given', async () => {
    await start({ selectedIds: [catalog.id], noneLabel: 'Any schema' });
    await answerLookup([catalog]);
    await answerSearch(schemaPage([dataset]));

    expect(button('Any schema').getAttribute('aria-pressed')).toBe('false');
    button('Any schema').click();

    expect(emitted).toEqual([[]]);
  });

  it('marks the none option as chosen when nothing is', async () => {
    await start({ noneLabel: 'Any schema' });
    await answerSearch(schemaPage([dataset]));

    expect(button('Any schema').getAttribute('aria-pressed')).toBe('true');
  });

  it('offers no none option in multiple mode', async () => {
    await start({ multiple: true, noneLabel: 'Any schema' });
    await answerSearch(schemaPage([dataset]));

    expect(element().textContent).not.toContain('Any schema');
  });

  it('adds a match to the whole list in multiple mode', async () => {
    await start({ multiple: true, selectedIds: [catalog.id] });
    await answerLookup([catalog]);
    await answerSearch(schemaPage([dataset, catalog]));

    button('Dataset v1.0.0').click();

    expect(emitted).toEqual([[catalog.id, dataset.id]]);
  });

  it('removes an already chosen match when it is clicked again in multiple mode', async () => {
    await start({ multiple: true, selectedIds: [catalog.id, dataset.id] });
    await answerLookup([catalog, dataset]);
    await answerSearch(schemaPage([dataset, catalog]));

    button('Dataset v1.0.0').click();

    expect(emitted).toEqual([[catalog.id]]);
  });

  it('names the chosen schemas by asking for them by id', async () => {
    await start({ multiple: true, selectedIds: [dataset.id, catalog.id] });

    const request = await answerLookup([catalog, dataset]);
    await answerSearch(schemaPage([]));

    expect(request.params.get('ids')).toBe(`${dataset.id},${catalog.id}`);
    const chips = [...element().querySelectorAll('.schema-picker__chip-text')].map((chip) =>
      chip.textContent.trim(),
    );
    expect(chips).toEqual(['Dataset v1.0.0', 'Catalog v1.0.0']);
  });

  it('asks for no names when nothing is chosen', async () => {
    await start();
    await answerSearch(schemaPage([]));

    httpMock.expectNone(isLookup);
    expect(element().querySelector('.schema-picker__chip')).toBeNull();
  });

  it('removes a chosen schema with its Remove button', async () => {
    await start({ multiple: true, selectedIds: [dataset.id, catalog.id] });
    await answerLookup([dataset, catalog]);
    await answerSearch(schemaPage([]));

    button('Remove Dataset v1.0.0').click();

    expect(emitted).toEqual([[catalog.id]]);
  });

  it('shows matches that are taken, but cannot be chosen', async () => {
    await start({ disabledIds: [catalog.id] });
    await answerSearch(schemaPage([dataset, catalog]));

    expect(button('Catalog v1.0.0').disabled).toBe(true);
    expect(button('Dataset v1.0.0').disabled).toBe(false);
  });

  it('disables every control when the picker is disabled', async () => {
    await start({ disabled: true, selectedIds: [dataset.id] });
    await answerLookup([dataset]);
    await answerSearch(schemaPage([dataset]));

    expect(element().querySelector('input')?.disabled).toBe(true);
    expect(button('Remove Dataset v1.0.0').disabled).toBe(true);
    expect(button('Dataset v1.0.0').disabled).toBe(true);
  });

  it('says how many of the matches are shown when there are more', async () => {
    await start();
    await answerSearch(
      schemaPage(
        Array.from({ length: MATCHES_SHOWN }, (_, i) => schema(`id-${String(i)}`, `S${String(i)}`)),
        42,
      ),
    );

    expect(element().textContent).toContain('Showing 10 of 42. Type to narrow them.');
  });

  it('does not say so when every match is shown', async () => {
    await start();
    await answerSearch(schemaPage([dataset]));

    expect(element().textContent).not.toContain('Type to narrow them.');
  });

  it('says so when no schema matches', async () => {
    await start();
    await answerSearch(schemaPage([]));

    expect(element().textContent).toContain('No schemas match.');
  });

  it('says so when the search fails', async () => {
    await start();

    httpMock.expectOne(isSearch).flush('boom', { status: 500, statusText: 'Server Error' });
    await settle();

    expect(element().querySelector('[role="alert"]')?.textContent).toContain(
      'Unable to search the schemas.',
    );
  });
});
