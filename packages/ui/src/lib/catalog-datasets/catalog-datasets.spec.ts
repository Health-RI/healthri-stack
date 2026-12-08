import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  type CatalogDatasetChoice,
  type CatalogDatasetRow,
  CatalogDatasets,
  type CatalogDatasetsLabels,
} from './catalog-datasets';

const LABELS: CatalogDatasetsLabels = {
  placeholder: 'The datasets in this catalog',
  open: (name) => `Open ${name}`,
  remove: (name) => `Remove ${name}`,
  locked: 'In the Metadata Point',
  choose: 'Choose dataset',
  search: 'Search datasets',
  searchPlaceholder: 'Search…',
  noMatches: 'No matches.',
};

const ROWS: CatalogDatasetRow[] = [
  { id: 'a', name: 'Heart failure cohort', href: '/datasets/a', locked: false },
  { id: 'b', name: 'Dutch Lifelines biobank', href: null, locked: true },
];

const CHOICES: CatalogDatasetChoice[] = [
  { id: 'c', name: 'COVID-19 ICU admissions' },
  { id: 'd', name: 'Rare disease registry' },
];

@Component({
  imports: [CatalogDatasets],
  templateUrl: './catalog-datasets.spec.host.html',
})
class TestHost {
  readonly rows = signal<readonly CatalogDatasetRow[]>(ROWS);
  readonly choices = signal<readonly CatalogDatasetChoice[]>(CHOICES);
  readonly canChoose = signal(true);
  readonly placeholder = signal(false);
  readonly labels = LABELS;
  readonly removed: string[] = [];
  readonly chosen: string[] = [];
  readonly searches: string[] = [];
}

describe('CatalogDatasets', () => {
  let fixture: ComponentFixture<TestHost>;

  function host(): HTMLElement {
    return fixture.nativeElement.querySelector('ui-catalog-datasets');
  }
  function toggle(): HTMLButtonElement {
    return host().querySelector('.catalog-datasets__toggle') as HTMLButtonElement;
  }
  function panel(): HTMLElement | null {
    return host().querySelector('.catalog-datasets__panel');
  }
  function search(): HTMLInputElement {
    return host().querySelector('input[type="search"]') as HTMLInputElement;
  }
  function results(): HTMLButtonElement[] {
    return Array.from(host().querySelectorAll('.catalog-datasets__result'));
  }
  function key(target: HTMLElement, name: string): void {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
    fixture.detectChanges();
  }
  async function openChooser(): Promise<void> {
    toggle().click();
    fixture.detectChanges();
    await fixture.whenStable();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    fixture.autoDetectChanges();
    await fixture.whenStable();
  });

  afterEach(() => fixture.destroy());

  it('is a group named by the field label, with the entry slot above the rows', () => {
    expect(host().getAttribute('role')).toBe('group');
    expect(host().getAttribute('aria-labelledby')).toBe('datasets-label');
    const entry = host().querySelector('input[type="url"]') as HTMLElement;
    const list = host().querySelector('.catalog-datasets__rows') as HTMLElement;
    expect(entry.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('lists each dataset with a named link to open it', () => {
    const rows = Array.from(host().querySelectorAll('.catalog-datasets__row'));
    expect(rows.map((row) => row.querySelector('.catalog-datasets__name')?.textContent)).toEqual([
      'Heart failure cohort',
      'Dutch Lifelines biobank',
    ]);
    const link = rows[0].querySelector('a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/datasets/a');
    expect(link.getAttribute('aria-label')).toBe('Open Heart failure cohort');
    expect(rows[1].querySelector('a')).toBeNull();
  });

  it('removes a row by its button, and shows a locked one a badge instead', () => {
    const rows = Array.from(host().querySelectorAll('.catalog-datasets__row'));
    const remove = rows[0].querySelector('button') as HTMLButtonElement;
    expect(remove.getAttribute('aria-label')).toBe('Remove Heart failure cohort');
    remove.click();
    expect(fixture.componentInstance.removed).toEqual(['a']);
    expect(rows[1].querySelector('button')).toBeNull();
    expect(rows[1].querySelector('.badge')?.textContent).toBe('In the Metadata Point');
  });

  it('opens the chooser as a disclosure, focuses its search and asks for the first results', async () => {
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    await openChooser();
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(toggle().getAttribute('aria-controls')).toBe(panel()?.id);
    expect(document.activeElement).toBe(search());
    expect(fixture.componentInstance.searches).toEqual(['']);
    const label = host().querySelector(`label[for="${search().id}"]`);
    expect(label?.textContent).toBe('Search datasets');
  });

  it('emits what is searched for', async () => {
    await openChooser();
    search().value = 'rare';
    search().dispatchEvent(new Event('input'));
    expect(fixture.componentInstance.searches).toEqual(['', 'rare']);
  });

  it('chooses a result, closes and returns focus to its button', async () => {
    await openChooser();
    results()[1].click();
    fixture.detectChanges();
    expect(fixture.componentInstance.chosen).toEqual(['d']);
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(toggle());
  });

  it('moves between the search and the results with the arrow keys, and closes on Escape', async () => {
    await openChooser();
    key(search(), 'ArrowDown');
    expect(document.activeElement).toBe(results()[0]);
    key(results()[0], 'ArrowDown');
    expect(document.activeElement).toBe(results()[1]);
    key(results()[1], 'ArrowDown');
    expect(document.activeElement).toBe(results()[1]);
    key(results()[1], 'ArrowUp');
    key(results()[0], 'ArrowUp');
    expect(document.activeElement).toBe(search());
    key(search(), 'Escape');
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(toggle());
  });

  it('says so when the search finds nothing', async () => {
    fixture.componentInstance.choices.set([]);
    await openChooser();
    expect(host().querySelector('.catalog-datasets__empty')?.textContent).toBe('No matches.');
  });

  it('closes on a click outside it', async () => {
    await openChooser();
    (fixture.nativeElement.querySelector('.outside') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(panel()).toBeNull();
  });

  it('offers no chooser when there is nothing to choose', () => {
    fixture.componentInstance.canChoose.set(false);
    fixture.detectChanges();
    expect(toggle()).toBeNull();
  });

  it('shows only a placeholder before the catalog exists', () => {
    fixture.componentInstance.placeholder.set(true);
    fixture.detectChanges();
    expect(host().querySelector('.catalog-datasets__placeholder')?.textContent).toBe(
      'The datasets in this catalog',
    );
    expect(host().querySelector('.catalog-datasets__rows')).toBeNull();
    expect(host().querySelector('input[type="url"]')).toBeNull();
  });
});
