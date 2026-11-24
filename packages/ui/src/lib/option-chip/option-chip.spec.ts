import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { PickerOption } from '../option-picker/picker-option';
import { OptionChip, type OptionChipLabels } from './option-chip';

const LABELS: OptionChipLabels = { remove: 'Remove', iri: 'IRI', deprecated: 'withdrawn' };

const HEALTH: PickerOption = {
  key: 'http://publications.europa.eu/resource/authority/data-theme/HEAL',
  label: 'Health',
  description: 'HEAL',
};

@Component({
  imports: [OptionChip],
  templateUrl: './option-chip.spec.host.html',
})
class TestHost {
  readonly option = signal<PickerOption>(HEALTH);
  readonly removable = signal(true);
  readonly editing = signal(false);
  readonly error = signal<string | null>(null);
  readonly labels = LABELS;
  removes = 0;
  edits = 0;
}

describe('OptionChip', () => {
  let fixture: ComponentFixture<TestHost>;

  function render(change: (host: TestHost) => void = () => undefined): HTMLElement {
    change(fixture.componentInstance);
    fixture.detectChanges();
    return fixture.nativeElement.querySelector('.option-chip');
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
  });

  it('shows the label, with the label, notation and IRI as its tooltip', () => {
    const chip = render();
    expect(chip.querySelector('.option-chip__text')?.textContent?.trim()).toBe('Health');
    expect(chip.title).toBe(`Health (HEAL)\n${HEALTH.key}`);
    expect(chip.querySelector('.option-chip__source')).toBeNull();
  });

  it('names its value and vocabulary on the remove button, and asks to remove it', () => {
    const chip = render((host) => host.option.set({ ...HEALTH, group: 'EU data themes' }));
    expect(chip.querySelector('.option-chip__source')?.textContent?.trim()).toBe('EU data themes');
    const remove = chip.querySelector<HTMLButtonElement>('.option-chip__remove');
    expect(remove?.getAttribute('aria-label')).toBe('Remove Health, EU data themes');
    remove?.click();
    expect(fixture.componentInstance.removes).toBe(1);
  });

  it('has no remove button when it is not removable', () => {
    const chip = render((host) => host.removable.set(false));
    expect(chip.querySelector('button')).toBeNull();
  });

  it('marks a withdrawn value for sight and for a screen reader', () => {
    const chip = render((host) => host.option.set({ ...HEALTH, deprecated: true }));
    expect(chip.classList).toContain('option-chip--deprecated');
    expect(chip.querySelector('.visually-hidden')?.textContent?.trim()).toBe('(withdrawn)');
  });

  it('lets a typed IRI be edited, tagged "IRI"', () => {
    const iri = 'https://w3id.org/example/purpose/Cohort';
    const chip = render((host) => host.option.set({ key: iri, label: iri, free: true }));
    expect(chip.querySelector('.option-chip__source')?.textContent?.trim()).toBe('IRI');
    const text = chip.querySelector<HTMLButtonElement>('button.option-chip__text');
    expect(text?.getAttribute('aria-pressed')).toBe('false');
    text?.click();
    expect(fixture.componentInstance.edits).toBe(1);
  });

  it('shows the typed IRI being edited as pressed', () => {
    const iri = 'https://w3id.org/example/purpose/Cohort';
    const chip = render((host) => {
      host.option.set({ key: iri, label: iri, free: true });
      host.editing.set(true);
    });
    expect(chip.classList).toContain('option-chip--editing');
    expect(chip.querySelector('button.option-chip__text')?.getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('shows the message of a flagged value under it', () => {
    const chip = render((host) => host.error.set('Not in the vocabulary.'));
    expect(chip.classList).toContain('option-chip--invalid');
    expect(chip.querySelector('.option-chip__hint')?.textContent?.trim()).toBe(
      'Not in the vocabulary.',
    );
  });
});
