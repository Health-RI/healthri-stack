import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { RepeatableValue } from '../repeatable-value-list/repeatable-values';
import type { UncommittedState } from '../repeatable-value-list/repeatable-value-list';
import { TagInput, type TagInputLabels } from './tag-input';

const LABELS: TagInputLabels = {
  entry: 'Keywords',
  placeholder: 'Add a value, or several separated by commas',
  language: 'Language',
  add: 'Add or update',
  remove: (value) => `Remove ${value}`,
  removeInvalid: (count) => `Remove ${count} invalid items`,
};

@Component({
  imports: [TagInput],
  templateUrl: './tag-input.spec.host.html',
})
class TestHost {
  readonly value = signal<readonly RepeatableValue[]>([]);
  readonly languages = signal<readonly string[]>([]);
  readonly maxPerLanguage = signal<number | null>(null);
  readonly disabled = signal(false);
  readonly labels = LABELS;
  readonly committed: (readonly RepeatableValue[])[] = [];
  readonly uncommitted: UncommittedState[] = [];
}

describe('TagInput', () => {
  let fixture: ComponentFixture<TestHost>;
  let host: TestHost;

  function render(): void {
    fixture.detectChanges();
  }

  function entry(): HTMLInputElement {
    return fixture.nativeElement.querySelector('input[data-repeatable-entry]');
  }

  function picker(): HTMLSelectElement | null {
    return fixture.nativeElement.querySelector('select');
  }

  function chips(): HTMLElement[] {
    return Array.from(fixture.nativeElement.querySelectorAll('.tag-input__chip'));
  }

  function chipButton(index: number): HTMLButtonElement {
    return chips().at(index)?.querySelector('.tag-input__value') as HTMLButtonElement;
  }

  function type(text: string): void {
    entry().value = text;
    entry().dispatchEvent(new Event('input'));
    render();
  }

  function press(target: HTMLElement, key: string, init: KeyboardEventInit = {}): void {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }));
    render();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    host = fixture.componentInstance;
    render();
  });

  it('labels the entry and shows no badges while empty', () => {
    expect(entry().getAttribute('aria-label')).toBe('Keywords');
    expect(entry().placeholder).toBe(LABELS.placeholder);
    expect(chips()).toHaveLength(0);
    expect(picker()).toBeNull();
  });

  it('adds a badge per comma-separated value on Enter and clears the entry', () => {
    type('cardiology, heart failure,');
    press(entry(), 'Enter');
    expect(host.value()).toEqual([{ value: 'cardiology' }, { value: 'heart failure' }]);
    expect(chips().map((chip) => chipButton(chips().indexOf(chip)).textContent?.trim())).toEqual([
      'cardiology',
      'heart failure',
    ]);
    expect(entry().value).toBe('');
    expect(host.committed).toEqual([[{ value: 'cardiology' }, { value: 'heart failure' }]]);
  });

  it('commits with the add button too', () => {
    type('registry');
    (fixture.nativeElement.querySelector('.value-entry__add') as HTMLButtonElement).click();
    render();
    expect(host.value()).toEqual([{ value: 'registry' }]);
  });

  it('skips a duplicate silently, in any case', () => {
    host.value.set([{ value: 'Cardiology' }]);
    render();
    type('cardiology');
    press(entry(), 'Enter');
    expect(host.value()).toEqual([{ value: 'Cardiology' }]);
    expect(host.committed).toEqual([[]]);
    expect(entry().value).toBe('');
  });

  it('keeps a comma in the one value of a field with one value per language', () => {
    host.languages.set(['en', 'nl']);
    host.maxPerLanguage.set(1);
    render();
    type('Heart failure, a cohort study');
    press(entry(), 'Enter');
    expect(host.value()).toEqual([{ value: 'Heart failure, a cohort study', language: 'en' }]);
  });

  it('tags each value with the picked language and disables a language at its cap', () => {
    host.languages.set(['en', 'nl']);
    host.maxPerLanguage.set(1);
    render();
    type('Heart failure cohort');
    press(entry(), 'Enter');
    const options = Array.from(picker()?.options ?? []);
    expect(options.map((option) => option.disabled)).toEqual([true, false]);
    expect(picker()?.value).toBe('nl');
    type('Hartfalencohort');
    press(entry(), 'Enter');
    expect(host.value()).toEqual([
      { value: 'Heart failure cohort', language: 'en' },
      { value: 'Hartfalencohort', language: 'nl' },
    ]);
    expect(
      (fixture.nativeElement.querySelector('.value-entry__add') as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('uses the language the user picks', () => {
    host.languages.set(['en', 'nl']);
    render();
    const select = picker() as HTMLSelectElement;
    select.value = 'nl';
    select.dispatchEvent(new Event('change'));
    type('hartfalen');
    press(entry(), 'Enter');
    expect(host.value()).toEqual([{ value: 'hartfalen', language: 'nl' }]);
    expect(chips()[0]?.querySelector('.value-language')?.textContent?.trim()).toBe('nl');
    // A space between the text and the tag, so a screen reader says two words, not "hartfalennl".
    expect(chipButton(0).textContent?.trim()).toBe('hartfalen nl');
  });

  it('edits a clicked badge in place, keeping and locking its language', () => {
    host.languages.set(['en', 'nl']);
    host.value.set([
      { value: 'cardiology', language: 'en' },
      { value: 'hartfalen', language: 'nl' },
    ]);
    render();
    chipButton(1).click();
    render();
    expect(entry().value).toBe('hartfalen');
    expect(chipButton(1).getAttribute('aria-pressed')).toBe('true');
    expect(picker()?.disabled).toBe(true);
    expect(picker()?.value).toBe('nl');
    type('hartfalen bij ouderen');
    press(entry(), 'Enter');
    expect(host.value()).toEqual([
      { value: 'cardiology', language: 'en' },
      { value: 'hartfalen bij ouderen', language: 'nl' },
    ]);
    expect(host.committed).toEqual([[{ value: 'hartfalen bij ouderen', language: 'nl' }]]);
    expect(picker()?.disabled).toBe(false);
    expect(chipButton(1).getAttribute('aria-pressed')).toBe('false');
  });

  it('removes a badge whose edit empties it', () => {
    host.value.set([{ value: 'cardiology' }, { value: 'oncology' }]);
    render();
    chipButton(0).click();
    render();
    type('');
    press(entry(), 'Enter');
    expect(host.value()).toEqual([{ value: 'oncology' }]);
  });

  it('merges an edit into the badge that already holds the text, never listing it twice', () => {
    host.value.set([{ value: 'cohort study' }, { value: 'heart failure' }]);
    render();
    chipButton(0).click();
    render();
    type('heart failure');
    press(entry(), 'Enter');
    expect(host.value()).toEqual([{ value: 'heart failure' }]);
    expect(host.committed).toEqual([[]]);
  });

  it('does not add the text while an input-method composition is being confirmed with Enter', () => {
    type('ハート');
    press(entry(), 'Enter', { isComposing: true });
    expect(host.value()).toEqual([]);
    expect(entry().value).toBe('ハート');
    press(entry(), 'Enter');
    expect(host.value()).toEqual([{ value: 'ハート' }]);
  });

  it('cancels an edit by clicking the badge again or with Escape', () => {
    host.value.set([{ value: 'cardiology' }]);
    render();
    chipButton(0).click();
    render();
    chipButton(0).click();
    render();
    expect(entry().value).toBe('');
    expect(chipButton(0).getAttribute('aria-pressed')).toBe('false');

    chipButton(0).click();
    render();
    type('cardio');
    press(entry(), 'Escape');
    expect(entry().value).toBe('');
    expect(host.value()).toEqual([{ value: 'cardiology' }]);
  });

  it('removes a badge with its remove button', () => {
    host.value.set([{ value: 'cardiology' }, { value: 'oncology' }]);
    render();
    const remove = chips()[0]?.querySelector('.tag-input__remove') as HTMLButtonElement;
    expect(remove.getAttribute('aria-label')).toBe('Remove cardiology');
    remove.click();
    render();
    expect(host.value()).toEqual([{ value: 'oncology' }]);
  });

  it('moves from an empty entry to the last badge on Backspace, and removes it on the next', () => {
    host.value.set([{ value: 'cardiology' }, { value: 'oncology' }]);
    render();
    entry().focus();
    press(entry(), 'Backspace');
    expect(document.activeElement).toBe(chipButton(1));
    expect(host.value()).toHaveLength(2);
    press(chipButton(1), 'Backspace');
    expect(host.value()).toEqual([{ value: 'cardiology' }]);
    expect(document.activeElement).toBe(chipButton(0));
  });

  it('moves between badges with the arrow keys, Home and End', () => {
    host.value.set([{ value: 'a' }, { value: 'b' }, { value: 'c' }]);
    render();
    chipButton(0).focus();
    press(chipButton(0), 'ArrowRight');
    expect(document.activeElement).toBe(chipButton(1));
    press(chipButton(1), 'End');
    expect(document.activeElement).toBe(chipButton(2));
    press(chipButton(2), 'ArrowRight');
    expect(document.activeElement).toBe(chipButton(2));
    press(chipButton(2), 'Home');
    expect(document.activeElement).toBe(chipButton(0));
    press(chipButton(0), 'ArrowLeft');
    expect(document.activeElement).toBe(chipButton(0));
  });

  it('reports text typed but not committed, and left behind', () => {
    type('cohort');
    expect(host.uncommitted).toEqual(['typing']);
    expect(entry().classList).toContain('value-entry__field--uncommitted');
    const outside = fixture.nativeElement.querySelector('.outside') as HTMLButtonElement;
    entry().dispatchEvent(new FocusEvent('focusout', { relatedTarget: outside }));
    render();
    expect(host.uncommitted).toEqual(['typing', 'left']);
    outside.click();
    render();
    expect(host.value()).toEqual([{ value: 'cohort' }]);
    expect(host.uncommitted).toEqual(['typing', 'left', 'none']);
  });

  it('does not count moving to its own add button as leaving', () => {
    type('cohort');
    const add = fixture.nativeElement.querySelector('.value-entry__add') as HTMLButtonElement;
    entry().dispatchEvent(new FocusEvent('focusout', { relatedTarget: add }));
    render();
    expect(host.uncommitted).toEqual(['typing']);
  });

  it("counts an edit as uncommitted only once it differs from the badge's value", () => {
    host.value.set([{ value: 'cardiology' }]);
    render();
    chipButton(0).click();
    render();
    expect(host.uncommitted).toEqual([]);
    type('cardiology!');
    expect(host.uncommitted).toEqual(['typing']);
  });

  it("marks a flagged badge, describes it by its messages and shows them while it's edited", () => {
    host.value.set([{ value: 'P1Y' }, { value: 'cohort', errors: ['Not a keyword'] }]);
    render();
    const chip = chips()[1] as HTMLElement;
    const hint = chip.querySelector('.value-hint') as HTMLElement;
    expect(chip.classList).toContain('tag-input__chip--invalid');
    expect(chipButton(1).getAttribute('aria-describedby')).toBe(hint.id);
    expect(hint.textContent?.trim()).toBe('Not a keyword');
    expect(hint.classList).toContain('visually-hidden');
    chipButton(1).click();
    render();
    expect(hint.classList).not.toContain('visually-hidden');
    expect(fixture.nativeElement.querySelector('ui-remove-invalid button')).toBeNull();
  });

  it('removes every flagged badge at once when there are several', () => {
    host.value.set([
      { value: 'cohort' },
      { value: 'P1Y', errors: ['Not a keyword'] },
      { value: '42', errors: ['Not a keyword'] },
    ]);
    render();
    const removeAll = fixture.nativeElement.querySelector(
      'ui-remove-invalid button',
    ) as HTMLButtonElement;
    expect(removeAll.textContent?.trim()).toBe('Remove 2 invalid items');
    removeAll.click();
    render();
    expect(host.value()).toEqual([{ value: 'cohort' }]);
  });

  it('shows the values read-only when disabled', () => {
    host.value.set([{ value: 'cardiology' }]);
    host.disabled.set(true);
    render();
    expect(entry().disabled).toBe(true);
    expect(chips()[0]?.querySelector('button')).toBeNull();
    expect(chips()[0]?.textContent?.trim()).toBe('cardiology');
  });
});
