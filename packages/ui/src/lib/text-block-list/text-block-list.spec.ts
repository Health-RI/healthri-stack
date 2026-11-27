import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { RepeatableValue } from '../repeatable-value-list/repeatable-values';
import { TextBlockList, type TextBlockListLabels } from './text-block-list';

const LABELS: TextBlockListLabels = {
  entry: 'Description',
  placeholder: 'Write a text, then add it to the list',
  language: 'Language',
  add: 'Add',
  remove: () => 'Remove this text',
  removeInvalid: (count) => `Remove ${count} invalid items`,
};

@Component({
  imports: [TextBlockList],
  templateUrl: './text-block-list.spec.host.html',
})
class TestHost {
  readonly value = signal<readonly RepeatableValue[]>([]);
  readonly languages = signal<readonly string[]>(['en', 'nl']);
  readonly disabled = signal(false);
  readonly labels = LABELS;
}

const DESCRIPTION =
  'A prospective cohort of 1,200 adults with heart failure.\nFollow-up every six months.';

describe('TextBlockList', () => {
  let fixture: ComponentFixture<TestHost>;
  let host: TestHost;

  function render(): void {
    fixture.detectChanges();
  }

  function entry(): HTMLTextAreaElement {
    return fixture.nativeElement.querySelector('textarea');
  }

  function rows(): HTMLElement[] {
    return Array.from(fixture.nativeElement.querySelectorAll('.value-row'));
  }

  function type(text: string): void {
    entry().value = text;
    entry().dispatchEvent(new Event('input'));
    render();
  }

  function press(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    entry().dispatchEvent(event);
    render();
    return event;
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    host = fixture.componentInstance;
    render();
  });

  it('labels the textarea and its visible add button', () => {
    expect(entry().getAttribute('aria-label')).toBe('Description');
    const add = fixture.nativeElement.querySelector('.text-block-list__add') as HTMLButtonElement;
    expect(add.textContent?.trim()).toBe('Add');
  });

  it('leaves a bare Enter to the textarea as a new line', () => {
    type('A prospective cohort');
    const event = press('Enter');
    expect(event.defaultPrevented).toBe(false);
    expect(host.value()).toEqual([]);
  });

  it('commits the whole text as one value on Ctrl+Enter or Cmd+Enter, commas and all', () => {
    type(DESCRIPTION);
    press('Enter', { ctrlKey: true });
    type('Een prospectief cohort, met follow-up.');
    press('Enter', { metaKey: true });
    expect(host.value()).toEqual([
      { value: DESCRIPTION, language: 'en' },
      { value: 'Een prospectief cohort, met follow-up.', language: 'en' },
    ]);
    expect(rows()[0]?.querySelector('.value-row__text')?.textContent).toBe(DESCRIPTION);
  });

  it('edits a clicked row in the textarea', () => {
    host.value.set([{ value: DESCRIPTION, language: 'en' }]);
    render();
    (rows()[0]?.querySelector('.value-row__value') as HTMLButtonElement).click();
    render();
    expect(entry().value).toBe(DESCRIPTION);
    expect(rows()[0]?.classList).toContain('value-row--selected');
    type('A retrospective cohort.');
    press('Enter', { ctrlKey: true });
    expect(host.value()).toEqual([{ value: 'A retrospective cohort.', language: 'en' }]);
  });

  it('removes a row with its remove button, whose label the app words', () => {
    host.value.set([{ value: DESCRIPTION, language: 'en' }]);
    render();
    const remove = rows()[0]?.querySelector('.value-action') as HTMLButtonElement;
    expect(remove.getAttribute('aria-label')).toBe('Remove this text');
    remove.click();
    render();
    expect(host.value()).toEqual([]);
    expect(rows()).toHaveLength(0);
  });

  it('shows the rows read-only when disabled', () => {
    host.value.set([{ value: DESCRIPTION, language: 'en' }]);
    host.disabled.set(true);
    render();
    expect(entry().disabled).toBe(true);
    expect(rows()[0]?.querySelector('button')).toBeNull();
    expect(rows()[0]?.classList).not.toContain('value-row--editable');
  });
});
