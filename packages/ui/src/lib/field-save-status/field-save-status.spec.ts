import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  FieldSaveStatus,
  type FieldSaveState,
  type FieldSaveStatusLabels,
} from './field-save-status';

const LABELS: FieldSaveStatusLabels = {
  saved: 'Saved',
  notSaved: 'Not saved',
  retry: 'Retry',
  save: 'Save',
};

const POP = 'field-save-status__badge--pop';

@Component({
  imports: [FieldSaveStatus],
  templateUrl: './field-save-status.spec.host.html',
})
class TestHost {
  readonly state = signal<FieldSaveState>('idle');
  readonly count = signal(0);
  readonly labels = LABELS;
  retries = 0;
  commits = 0;

  onRetry(): void {
    this.retries += 1;
  }

  onCommit(): void {
    this.commits += 1;
  }
}

describe('FieldSaveStatus', () => {
  let fixture: ComponentFixture<TestHost>;

  /** One finished save, ending in `state`. */
  function settle(state: FieldSaveState): void {
    fixture.componentInstance.state.set(state);
    fixture.componentInstance.count.update((count) => count + 1);
    fixture.detectChanges();
  }

  function status(): HTMLElement {
    return fixture.nativeElement.querySelector('ui-field-save-status');
  }

  function badge(): HTMLElement | null {
    return status().querySelector('.field-save-status__badge');
  }

  function button(): HTMLButtonElement | null {
    return status().querySelector('button');
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();
  });

  it('is a polite live region that shows nothing while idle', () => {
    expect(status().getAttribute('aria-live')).toBe('polite');
    expect(status().textContent?.trim()).toBe('');
  });

  it('shows "Saved" after a save, without a bounce the first time', () => {
    settle('saved');
    expect(badge()?.textContent?.trim()).toBe('Saved');
    expect(badge()?.classList.contains(POP)).toBe(false);
    expect(button()).toBeNull();
  });

  it('bounces a second save made while "Saved" still shows', () => {
    settle('saved');
    const first = badge();
    settle('saved');
    expect(badge()).not.toBe(first);
    expect(badge()?.classList.contains(POP)).toBe(true);
  });

  it('does not bounce a save made after "Saved" has faded out', () => {
    settle('saved');
    status()
      .querySelector('.field-save-status__saved')
      ?.dispatchEvent(new Event('animationend', { bubbles: true }));
    settle('saved');
    expect(badge()?.classList.contains(POP)).toBe(false);
  });

  it("does not take the bounce of the badge inside for the fade's end", () => {
    settle('saved');
    settle('saved');
    badge()?.dispatchEvent(new Event('animationend', { bubbles: true }));
    settle('saved');
    expect(badge()?.classList.contains(POP)).toBe(true);
  });

  it('shows "Not saved" with a Retry that asks to send the save again', () => {
    settle('error');
    expect(badge()?.textContent?.trim()).toBe('Not saved');
    expect(badge()?.classList.contains(POP)).toBe(false);
    button()?.click();
    expect(fixture.componentInstance.retries).toBe(1);
  });

  it('bounces "Not saved" when a Retry fails again', () => {
    settle('error');
    settle('error');
    expect(badge()?.classList.contains(POP)).toBe(true);
  });

  it('does not bounce "Saved" that follows a failure', () => {
    settle('error');
    settle('saved');
    expect(badge()?.classList.contains(POP)).toBe(false);
  });

  it('offers a Save button for uncommitted text, which asks to commit it', () => {
    fixture.componentInstance.state.set('unsaved');
    fixture.detectChanges();
    expect(badge()).toBeNull();
    expect(button()?.textContent?.trim()).toBe('Save');
    button()?.click();
    expect(fixture.componentInstance.commits).toBe(1);
  });
});
