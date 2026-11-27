import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SaveStatus, type SaveStatusLabels, type SaveStatusState } from './save-status';

const LABELS: SaveStatusLabels = { saving: 'Saving…', saved: 'Saved', error: 'Not saved' };

@Component({
  imports: [SaveStatus],
  templateUrl: './save-status.spec.host.html',
})
class TestHost {
  readonly state = signal<SaveStatusState>('idle');
  readonly labels = LABELS;
}

describe('SaveStatus', () => {
  function render(state: SaveStatusState): HTMLElement {
    const fixture = TestBed.createComponent(TestHost);
    fixture.componentInstance.state.set(state);
    fixture.detectChanges();
    return fixture.nativeElement.querySelector('ui-save-status');
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
  });

  it('is a status live region that says nothing while idle', () => {
    const status = render('idle');
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent?.trim()).toBe('');
  });

  it.each<[SaveStatusState, string, string]>([
    ['saving', 'Saving…', 'save-status__item--saving'],
    ['saved', 'Saved', 'save-status__item--saved'],
    ['error', 'Not saved', 'save-status__item--error'],
  ])('shows only the words of the %s state', (state, words, itemClass) => {
    const status = render(state);
    expect(status.textContent?.trim()).toBe(words);
    expect(status.querySelectorAll('.save-status__item')).toHaveLength(1);
    expect(status.querySelector(`.${itemClass}`)).not.toBeNull();
  });

  it('replaces the shown words when the state changes, which restarts their timing', () => {
    const fixture = TestBed.createComponent(TestHost);
    fixture.componentInstance.state.set('saving');
    fixture.detectChanges();
    const saving = fixture.nativeElement.querySelector('.save-status__item');

    fixture.componentInstance.state.set('saved');
    fixture.detectChanges();
    const saved = fixture.nativeElement.querySelector('.save-status__item');

    expect(saved).not.toBe(saving);
    expect(saved.textContent.trim()).toBe('Saved');
  });
});
