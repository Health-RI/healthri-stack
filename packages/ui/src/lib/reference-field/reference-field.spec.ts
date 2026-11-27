import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  ReferenceField,
  type ReferenceFieldLabels,
  type ReferenceFieldRecord,
} from './reference-field';

const LABELS: ReferenceFieldLabels = {
  choose: 'Choose publisher',
  change: 'Change publisher',
  create: 'Create new publisher',
  add: 'Add publisher',
  search: 'Search publishers',
  searchPlaceholder: 'Search…',
  results: 'Publishers',
  noMatches: 'No matches.',
  open: 'Open',
  remove: 'Remove',
};

const RADBOUDUMC: ReferenceFieldRecord = {
  id: 'pub-1',
  name: 'Radboudumc',
  summary: 'ROR 05wg1m734',
};
const UMCU: ReferenceFieldRecord = { id: 'pub-2', name: 'UMC Utrecht' };
const LUMC: ReferenceFieldRecord = { id: 'pub-3', name: 'LUMC' };

@Component({
  imports: [ReferenceField],
  templateUrl: './reference-field.spec.host.html',
})
class TestHost {
  readonly labels = LABELS;
  readonly values = signal<readonly ReferenceFieldRecord[]>([]);
  readonly choices = signal<readonly ReferenceFieldRecord[]>([UMCU, LUMC]);
  readonly multiple = signal(false);
  readonly canChoose = signal(true);
  readonly disabled = signal(false);
  readonly error = signal<string | null>(null);
  readonly events: string[] = [];
}

// jsdom has no layout and so no `scrollIntoView`; this records which element was scrolled to.
const scrolled: string[] = [];
Element.prototype.scrollIntoView = function (this: Element) {
  scrolled.push(this.id);
};

describe('ReferenceField', () => {
  let fixture: ComponentFixture<TestHost>;

  function field(): HTMLElement {
    return fixture.nativeElement.querySelector('ui-reference-field');
  }

  function buttons(): HTMLButtonElement[] {
    return [...field().querySelectorAll<HTMLButtonElement>('button')];
  }

  function button(name: string): HTMLButtonElement | undefined {
    return buttons().find(
      (each) => (each.getAttribute('aria-label') ?? each.textContent?.trim()) === name,
    );
  }

  function search(): HTMLInputElement | null {
    return field().querySelector('input[role="combobox"]');
  }

  function key(target: Element, name: string): void {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
    fixture.detectChanges();
  }

  async function openChooser(): Promise<void> {
    button('Choose publisher')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
  }

  beforeEach(async () => {
    scrolled.length = 0;
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();
  });

  it('is a group named by its legend', () => {
    expect(field().querySelector('fieldset legend')?.textContent?.trim()).toBe('Publisher');
  });

  it('shows each linked record with its summary, and buttons to open and remove it', () => {
    fixture.componentInstance.values.set([RADBOUDUMC]);
    fixture.detectChanges();
    const tile = field().querySelector('.reference-field__value');
    expect(tile?.querySelector('.reference-field__name')?.textContent).toBe('Radboudumc');
    expect(tile?.querySelector('.reference-field__summary')?.textContent).toBe('ROR 05wg1m734');

    button('Open Radboudumc')?.click();
    button('Remove Radboudumc')?.click();
    expect(fixture.componentInstance.events).toEqual(['edit pub-1', 'remove pub-1']);
  });

  it('offers to choose or to create while empty', () => {
    expect(button('Choose publisher')).toBeDefined();
    button('Create new publisher')?.click();
    expect(fixture.componentInstance.events).toEqual(['create']);
  });

  it('offers only "Change" once a single-valued field links a record', () => {
    fixture.componentInstance.values.set([RADBOUDUMC]);
    fixture.detectChanges();
    expect(button('Change publisher')).toBeDefined();
    expect(button('Choose publisher')).toBeUndefined();
    expect(button('Create new publisher')).toBeUndefined();
  });

  it('keeps offering both for a field of several records', () => {
    fixture.componentInstance.multiple.set(true);
    fixture.componentInstance.values.set([RADBOUDUMC]);
    fixture.detectChanges();
    expect(button('Choose publisher')).toBeDefined();
    expect(button('Create new publisher')).toBeDefined();
  });

  it('names the create button when there is nothing to choose', () => {
    fixture.componentInstance.canChoose.set(false);
    fixture.detectChanges();
    expect(button('Choose publisher')).toBeUndefined();
    expect(button('Add publisher')).toBeDefined();
  });

  it('opens the chooser, focuses its search and asks for matches', async () => {
    const toggle = button('Choose publisher');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    await openChooser();
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(search());
    expect(search()?.getAttribute('aria-label')).toBe('Search publishers');
    expect(fixture.componentInstance.events).toEqual(['search ']);

    const input = search() as HTMLInputElement;
    input.value = 'umc';
    input.dispatchEvent(new Event('input'));
    expect(fixture.componentInstance.events).toEqual(['search ', 'search umc']);
  });

  it('moves through the matches with the arrow keys and links one with Enter', async () => {
    await openChooser();
    const input = search() as HTMLInputElement;
    key(input, 'ArrowDown');
    key(input, 'ArrowDown');
    const options = field().querySelectorAll('[role="option"]');
    expect(input.getAttribute('aria-activedescendant')).toBe(options[1].id);
    expect(options[1].getAttribute('aria-selected')).toBe('true');

    key(input, 'ArrowUp');
    key(input, 'Enter');
    expect(fixture.componentInstance.events).toContain('choose pub-2');
    expect(search()).toBeNull();
    expect(document.activeElement).toBe(button('Choose publisher'));
  });

  it('scrolls the match the arrow keys reach into view', async () => {
    await openChooser();
    const input = search() as HTMLInputElement;
    key(input, 'ArrowDown');
    await fixture.whenStable();
    const options = field().querySelectorAll('[role="option"]');
    expect(scrolled).toEqual([options[0].id]);
  });

  it('does not submit a form around it on Enter, with or without a match highlighted', async () => {
    await openChooser();
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    (search() as HTMLInputElement).dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
  });

  it('links a match that is clicked', async () => {
    await openChooser();
    field().querySelectorAll<HTMLElement>('[role="option"]')[1].click();
    expect(fixture.componentInstance.events).toContain('choose pub-3');
  });

  it('closes on Escape, giving focus back to its button', async () => {
    await openChooser();
    key(search() as HTMLInputElement, 'Escape');
    expect(search()).toBeNull();
    expect(document.activeElement).toBe(button('Choose publisher'));
  });

  it('says so when nothing matches', async () => {
    fixture.componentInstance.choices.set([]);
    await openChooser();
    expect(field().querySelector('[role="status"]')?.textContent?.trim()).toBe('No matches.');
  });

  it('shows the records but no actions when disabled', () => {
    fixture.componentInstance.values.set([RADBOUDUMC]);
    fixture.componentInstance.disabled.set(true);
    fixture.detectChanges();
    expect(field().querySelector('fieldset')?.disabled).toBe(true);
    expect(button('Remove Radboudumc')).toBeUndefined();
    expect(button('Change publisher')).toBeUndefined();
  });

  it('shows an error, described on the group', () => {
    fixture.componentInstance.error.set('Choose the organisation that publishes the dataset.');
    fixture.detectChanges();
    const error = field().querySelector('.field-error');
    expect(error?.textContent?.trim()).toBe('Choose the organisation that publishes the dataset.');
    expect(field().querySelector('fieldset')?.getAttribute('aria-describedby')).toBe(error?.id);
  });
});
