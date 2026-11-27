import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { InlineSubform, InlineSubformItem, type InlineSubformLabels } from './inline-subform';

const LABELS: InlineSubformLabels = {
  item: 'Period of time',
  add: 'Add period of time',
  remove: 'Remove period of time',
};

interface Period {
  readonly start: string;
  readonly end: string;
}

@Component({
  imports: [InlineSubform, InlineSubformItem],
  templateUrl: './inline-subform.spec.host.html',
})
class TestHost {
  readonly labels = LABELS;
  readonly periods = signal<readonly Period[]>([{ start: '2015-01-01', end: '2019-12-31' }]);
  readonly multiple = signal(true);
  readonly canAdd = signal(true);
  readonly disabled = signal(false);
  readonly error = signal<string | null>(null);
  removed: number[] = [];

  addPeriod(): void {
    this.periods.update((periods) => [...periods, { start: '', end: '' }]);
  }

  removePeriod(index: number): void {
    this.removed.push(index);
    this.periods.update((periods) => periods.filter((_, each) => each !== index));
  }
}

describe('InlineSubform', () => {
  let fixture: ComponentFixture<TestHost>;

  function host(): HTMLElement {
    return fixture.nativeElement.querySelector('ui-inline-subform');
  }

  function items(): HTMLElement[] {
    return [...host().querySelectorAll<HTMLElement>('.inline-subform__item')];
  }

  function addButton(): HTMLButtonElement | null {
    return host().querySelector('.inline-subform__add');
  }

  function removeButtons(): HTMLButtonElement[] {
    return [...host().querySelectorAll<HTMLButtonElement>('.inline-subform__remove')];
  }

  async function render(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    await render();
  });

  it('is a group with its legend, rendering each value through the template', () => {
    expect(host().querySelector('fieldset > legend')?.textContent?.trim()).toBe(
      'Temporal coverage',
    );
    expect(items()).toHaveLength(1);
    expect(items()[0].querySelector<HTMLInputElement>('.start')?.value).toBe('2015-01-01');
  });

  it('names each value by its heading, numbered once there are several', async () => {
    const name = (item: HTMLElement): string | null | undefined =>
      host()
        .querySelector(`#${item.getAttribute('aria-labelledby')}`)
        ?.textContent?.trim();
    expect(name(items()[0])).toBe('Period of time');
    expect(removeButtons()[0].getAttribute('aria-label')).toBe('Remove period of time');

    addButton()?.click();
    await render();
    expect(items().map(name)).toEqual(['Period of time 1', 'Period of time 2']);
    expect(removeButtons()[1].getAttribute('aria-label')).toBe('Remove period of time 2');
  });

  it('adds a value that fades in with focus on its first field', async () => {
    addButton()?.click();
    await render();
    expect(items()).toHaveLength(2);
    expect(items()[1].classList).toContain('inline-subform__item--enter');
    expect(document.activeElement).toBe(items()[1].querySelector('.start'));
    expect(items()[0].classList).not.toContain('inline-subform__item--enter');
  });

  it('asks to remove a value by its index and keeps focus on the add button', async () => {
    addButton()?.click();
    await render();
    removeButtons()[0].click();
    await render();
    expect(fixture.componentInstance.removed).toEqual([0]);
    expect(items()).toHaveLength(1);
    expect(document.activeElement).toBe(addButton());
  });

  it('keeps a value in place when it is replaced by an updated copy', async () => {
    const before = items()[0];
    fixture.componentInstance.periods.set([{ start: '2016-01-01', end: '2019-12-31' }]);
    await render();
    expect(items()[0]).toBe(before);
    expect(before.querySelector<HTMLInputElement>('.start')?.value).toBe('2016-01-01');
  });

  it('disables adding while the consumer does not allow it', async () => {
    fixture.componentInstance.canAdd.set(false);
    await render();
    expect(addButton()?.disabled).toBe(true);
  });

  it('offers to add a single value only while there is none, and focuses the group after removing it', async () => {
    fixture.componentInstance.multiple.set(false);
    await render();
    expect(addButton()).toBeNull();
    removeButtons()[0].click();
    await render();
    expect(items()).toHaveLength(0);
    expect(addButton()).not.toBeNull();
    expect(document.activeElement).toBe(addButton());
  });

  it('disables every field and hides the buttons when disabled', async () => {
    fixture.componentInstance.disabled.set(true);
    await render();
    expect(host().querySelector('fieldset')?.disabled).toBe(true);
    expect(addButton()).toBeNull();
    expect(removeButtons()).toHaveLength(0);
  });

  it('shows an error, described on the group', async () => {
    fixture.componentInstance.error.set('The end date lies before the start date.');
    await render();
    const error = host().querySelector('.field-error');
    expect(error?.textContent?.trim()).toBe('The end date lies before the start date.');
    expect(host().querySelector('fieldset')?.getAttribute('aria-describedby')).toBe(error?.id);
  });
});
