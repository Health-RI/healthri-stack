import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { ControlValidity } from '../control-state/control-state';
import { FieldShell } from '../field-shell/field-shell';
import { DurationInput, type DurationInputLabels } from './duration-input';

const LABELS: DurationInputLabels = {
  number: 'Number',
  period: 'Period',
  choosePeriod: 'Choose a period',
  units: {
    minutes: 'minutes',
    hours: 'hours',
    days: 'days',
    weeks: 'weeks',
    months: 'months',
    years: 'years',
  },
  storedAs: 'Stored as',
  notADuration: 'This is not a valid duration.',
};

@Component({
  imports: [DurationInput],
  templateUrl: './duration-input.spec.host.html',
})
class TestHost {
  readonly value = signal('');
  readonly disabled = signal(false);
  readonly validity = signal<ControlValidity | null>(null);
  readonly saving = signal(false);
  readonly labels = LABELS;
  readonly committed: string[] = [];
}

describe('DurationInput', () => {
  let fixture: ComponentFixture<TestHost>;

  function host(): HTMLElement {
    return fixture.nativeElement.querySelector('ui-duration-input');
  }
  function number(): HTMLInputElement {
    return host().querySelector('input') as HTMLInputElement;
  }
  function unit(): HTMLSelectElement {
    return host().querySelector('select') as HTMLSelectElement;
  }
  function code(): HTMLElement | null {
    return host().querySelector('.duration-input__code');
  }
  function show(value: string): void {
    fixture.componentInstance.value.set(value);
    fixture.detectChanges();
  }
  function typeNumber(text: string): void {
    number().value = text;
    number().dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }
  function choose(period: string): void {
    unit().value = period;
    unit().dispatchEvent(new Event('change'));
    fixture.detectChanges();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();
  });

  it('is a group named by the field label, its two controls named by their own labels', () => {
    expect(host().getAttribute('role')).toBe('group');
    expect(host().getAttribute('aria-labelledby')).toBe('duration-label');
    expect(number().getAttribute('aria-label')).toBe('Number');
    expect(unit().getAttribute('aria-label')).toBe('Period');
    expect(Array.from(unit().options).map((o) => o.text.trim())).toEqual([
      'Choose a period',
      'minutes',
      'hours',
      'days',
      'weeks',
      'months',
      'years',
    ]);
  });

  it('starts empty, with no code shown', () => {
    expect(number().value).toBe('');
    expect(unit().value).toBe('');
    expect(code()).toBeNull();
  });

  it('shows a stored code as its number and period, and the code in the badge', () => {
    show('P1Y2M');
    expect(number().value).toBe('14');
    expect(unit().value).toBe('months');
    expect(code()?.textContent).toContain('P1Y2M');
  });

  it('shows a code it cannot show as one period only as its code', () => {
    show('P1M15D');
    expect(number().value).toBe('');
    expect(unit().value).toBe('');
    expect(code()?.textContent).toContain('P1M15D');
    expect(code()?.classList.contains('duration-input__code--invalid')).toBe(false);
  });

  it('shows the code the inputs make once the user edits', () => {
    show('P1Y2M');
    typeNumber('15');
    expect(code()?.textContent).toContain('P15M');
    typeNumber('');
    expect(code()).toBeNull();
  });

  it('writes the code once a number and a period make one, and commits it', () => {
    typeNumber('3');
    expect(fixture.componentInstance.value()).toBe('');
    expect(code()).toBeNull();

    choose('months');
    expect(fixture.componentInstance.value()).toBe('P3M');
    expect(code()?.textContent).toContain('P3M');
    expect(fixture.componentInstance.committed).toEqual(['P3M']);
  });

  it('follows typing in the number and commits on its change', () => {
    show('P3M');
    typeNumber('6');
    expect(fixture.componentInstance.value()).toBe('P6M');
    number().dispatchEvent(new Event('change'));
    expect(fixture.componentInstance.committed).toEqual(['P6M']);
  });

  it('keeps the period the user chose when its code reads back as another (2 weeks is P14D)', () => {
    typeNumber('2');
    choose('weeks');
    expect(fixture.componentInstance.value()).toBe('P14D');
    expect(unit().value).toBe('weeks');
    expect(number().value).toBe('2');
  });

  it('holds back an incomplete pair: no value, no commit', () => {
    show('P3M');
    choose('');
    expect(fixture.componentInstance.value()).toBe('P3M');
    typeNumber('2.5');
    choose('days');
    expect(fixture.componentInstance.value()).toBe('P3M');
    expect(fixture.componentInstance.committed).toEqual([]);
  });

  it('empties the value when the number is emptied', () => {
    show('P3M');
    typeNumber('');
    expect(fixture.componentInstance.value()).toBe('');
    number().dispatchEvent(new Event('change'));
    expect(fixture.componentInstance.committed).toEqual(['']);
  });

  it('keeps text that is no duration, shows it flagged and marks the controls invalid', () => {
    show('about three months');
    const flag = host().querySelector('.duration-input__flag') as HTMLElement;
    expect(code()?.textContent).toContain('about three months');
    expect(code()?.classList.contains('duration-input__code--invalid')).toBe(true);
    expect(flag.textContent).toBe('This is not a valid duration.');
    expect(host().getAttribute('aria-describedby')).toBe(flag.id);
    expect(number().getAttribute('aria-invalid')).toBe('true');

    typeNumber('3');
    choose('months');
    expect(fixture.componentInstance.value()).toBe('P3M');
    expect(host().querySelector('.duration-input__flag')).toBeNull();
  });

  it('shows validity and a save in flight inside the controls', () => {
    fixture.componentInstance.validity.set('valid');
    fixture.componentInstance.saving.set(true);
    fixture.detectChanges();
    const states = host().querySelectorAll('ui-control-state');
    expect(states[0].classList.contains('control-state--saving')).toBe(true);
    expect(states[1].classList.contains('control-state--saving')).toBe(false);
    expect(states[1].classList.contains('control-state--valid')).toBe(true);
  });

  it('disables both controls', () => {
    fixture.componentInstance.disabled.set(true);
    fixture.detectChanges();
    expect(number().disabled).toBe(true);
    expect(unit().disabled).toBe(true);
  });
});

@Component({
  imports: [DurationInput, FieldShell],
  templateUrl: './duration-input.spec.shell-host.html',
})
class ShellHost {
  readonly labels = LABELS;
  readonly shellLabels = { required: 'Required', recommended: 'Recommended' };
}

describe('DurationInput in a FieldShell', () => {
  it('takes the shell label, description and error, and its label focuses the number', async () => {
    await TestBed.configureTestingModule({ imports: [ShellHost] }).compileComponents();
    const fixture = TestBed.createComponent(ShellHost);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const label = root.querySelector('label') as HTMLLabelElement;
    const group = root.querySelector('ui-duration-input') as HTMLElement;
    const input = group.querySelector('input') as HTMLInputElement;
    const hint = root.querySelector('.field-hint') as HTMLElement;
    const error = root.querySelector('.field-error') as HTMLElement;

    expect(label.htmlFor).toBe(input.id);
    expect(group.getAttribute('aria-labelledby')).toBe(label.id);
    expect(group.getAttribute('aria-describedby')).toBe(`${hint.id} ${error.id}`);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-required')).toBe('true');
  });
});
