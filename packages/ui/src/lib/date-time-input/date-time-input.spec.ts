import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { DateTimeKind } from './date-time';
import { DateTimeInput, type DateTimeInputLabels } from './date-time-input';

const LABELS: DateTimeInputLabels = {
  date: 'Date',
  time: 'Time (optional)',
  notADate: 'This is not a valid date:',
};

/** A local wall-clock moment as the UTC text the server stores; keeps the tests zone-proof. */
function utcOf(year: number, month: number, day: number, hours = 0, minutes = 0): string {
  return new Date(year, month - 1, day, hours, minutes).toISOString();
}

@Component({
  imports: [DateTimeInput],
  templateUrl: './date-time-input.spec.host.html',
})
class TestHost {
  readonly kind = signal<DateTimeKind>('dateTime');
  readonly value = signal('');
  readonly disabled = signal(false);
  readonly labels = LABELS;
  readonly committed: string[] = [];
}

describe('DateTimeInput', () => {
  let fixture: ComponentFixture<TestHost>;

  function host(): HTMLElement {
    return fixture.nativeElement.querySelector('ui-date-time-input');
  }
  function date(): HTMLInputElement {
    return host().querySelector('input[type="date"]') as HTMLInputElement;
  }
  function time(): HTMLInputElement | null {
    return host().querySelector('input[type="time"]');
  }
  function set(change: (host: TestHost) => void): void {
    change(fixture.componentInstance);
    fixture.detectChanges();
  }
  function enter(input: HTMLInputElement, text: string): void {
    input.value = text;
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();
  });

  describe('as a date-time', () => {
    it('is a group of a date and an optional time, named by the field label', () => {
      expect(host().getAttribute('role')).toBe('group');
      expect(host().getAttribute('aria-labelledby')).toBe('issued-label');
      expect(date().getAttribute('aria-label')).toBe('Date');
      expect(time()?.getAttribute('aria-label')).toBe('Time (optional)');
    });

    it('shows a stored UTC moment in local date and time', () => {
      set((h) => h.value.set(utcOf(2026, 3, 1, 14, 30)));
      expect(date().value).toBe('2026-03-01');
      expect(time()?.value).toBe('14:30');
    });

    it('writes a date alone as local midnight in UTC, and a time added to it', () => {
      enter(date(), '2026-03-01');
      expect(fixture.componentInstance.value()).toBe(utcOf(2026, 3, 1));
      enter(time() as HTMLInputElement, '09:15');
      expect(fixture.componentInstance.value()).toBe(utcOf(2026, 3, 1, 9, 15));
      expect(fixture.componentInstance.committed).toEqual([
        utcOf(2026, 3, 1),
        utcOf(2026, 3, 1, 9, 15),
      ]);
      // The component's own write doesn't reset what the inputs show.
      expect(time()?.value).toBe('09:15');
    });

    it('writes nothing for a time without a date', () => {
      enter(time() as HTMLInputElement, '09:15');
      expect(fixture.componentInstance.value()).toBe('');
      expect(fixture.componentInstance.committed).toEqual([]);
    });

    it('empties the value when the date is emptied', () => {
      set((h) => h.value.set(utcOf(2026, 3, 1, 14, 30)));
      enter(date(), '');
      expect(fixture.componentInstance.value()).toBe('');
    });
  });

  describe('as a date', () => {
    beforeEach(() => set((h) => h.kind.set('date')));

    it('is one date input, no group, named by the field label', () => {
      expect(host().hasAttribute('role')).toBe(false);
      expect(time()).toBeNull();
      expect(date().getAttribute('aria-labelledby')).toBe('issued-label');
      expect(date().hasAttribute('aria-label')).toBe(false);
    });

    it('shows and writes the date itself, with no time zone', () => {
      set((h) => h.value.set('2024-11-05'));
      expect(date().value).toBe('2024-11-05');
      enter(date(), '2025-01-31');
      expect(fixture.componentInstance.value()).toBe('2025-01-31');
      expect(fixture.componentInstance.committed).toEqual(['2025-01-31']);
    });
  });

  it('keeps stored text that is not a date, shows it flagged and marks the control invalid', () => {
    set((h) => h.value.set('spring 2026'));
    const flag = host().querySelector('.date-time-input__flag') as HTMLElement;
    expect(flag.textContent).toContain('This is not a valid date:');
    expect(flag.textContent).toContain('spring 2026');
    expect(host().getAttribute('aria-describedby')).toBe(flag.id);
    expect(date().getAttribute('aria-invalid')).toBe('true');
    expect(date().value).toBe('');
    expect(fixture.componentInstance.value()).toBe('spring 2026');
  });

  it('disables both inputs', () => {
    set((h) => h.disabled.set(true));
    expect(date().disabled).toBe(true);
    expect(time()?.disabled).toBe(true);
  });
});
