import { Component, computed, inject, input, linkedSignal, model, output } from '@angular/core';
import { ControlState, type ControlValidity } from '../control-state/control-state';
import { FieldShell } from '../field-shell/field-shell';
import { TextField } from '../text-field/text-field';
import {
  type DateTimeKind,
  type LocalDateTime,
  assembleUtc,
  isIsoDate,
  readDateTime,
} from './date-time';

/** The words of the date control; the app's to word. */
export interface DateTimeInputLabels {
  /** The date input's own name beside the time, e.g. "Date". */
  readonly date: string;
  /** The time input's name, e.g. "Time (optional)". */
  readonly time: string;
  /** Shown before stored text that is not a date, e.g. "This is not a valid date:". */
  readonly notADate: string;
}

/**
 * The value the inputs make: the date itself, or the date and time as a UTC moment. '' is a
 * deliberate clear; `null` is an entry that is not a date, which is no value.
 */
function targetOf(draft: LocalDateTime, kind: DateTimeKind): string | null {
  if (kind === 'dateTime') {
    return assembleUtc(draft.date, draft.time);
  }
  return draft.date === '' || isIsoDate(draft.date) ? draft.date : null;
}

/**
 * A date (`xsd:date`) or a date and an optional time (`xsd:dateTime`) in the browser's native
 * pickers; ported from fairdata-form's `widgets/datetime.html` and `datetime-local.js`. `kind`
 * is the datatype switch: `date` is one date input, `dateTime` a required date plus an optional
 * time, where an empty time means local midnight.
 *
 * The value (`value`, a two-way `model`) is ISO text: `2026-03-01` for a date, the UTC moment
 * (`2026-03-01T13:30:00.000Z`) for a date-time. The inputs show a date-time in the browser's local
 * wall clock and the component converts it back to UTC as it writes (see `date-time.ts`).
 *
 * - A time without a date is not a value yet: nothing is written. Emptying the date empties it.
 * - Store-then-flag: stored text that is not a date is kept, the inputs stay empty and a message
 *   shows that text, so nothing is thrown away until the user picks a date.
 *
 * `value` follows every pick; `committed` fires on the native `change` with the value to save.
 * Inside a `FieldShell` the date input takes the shell's control id (its label focuses it), and
 * the control is named by the label and described by the description, help and error.
 */
@Component({
  selector: 'ui-date-time-input',
  imports: [ControlState, TextField],
  templateUrl: './date-time-input.html',
  styleUrl: './date-time-input.scss',
  host: {
    '[attr.role]': 'kind() === "dateTime" ? "group" : null',
    '[attr.aria-labelledby]': 'kind() === "dateTime" ? labelledBy() : null',
    '[attr.aria-describedby]': 'kind() === "dateTime" ? describedBy() : null',
  },
})
export class DateTimeInput {
  readonly kind = input<DateTimeKind>('dateTime');
  /** ISO text: `YYYY-MM-DD` for a date, a UTC moment for a date-time; empty for none. */
  readonly value = model('');
  readonly labels = input.required<DateTimeInputLabels>();
  readonly disabled = input(false);
  /** The stored value's validity, drawn inside the controls (see `ControlState`). */
  readonly validity = input<ControlValidity | null>(null);
  /** A save of this field is in flight: a spinner in the date input. */
  readonly saving = input(false);
  /** The id of the element naming the control, when it is not inside a `FieldShell`. */
  readonly ariaLabelledBy = input<string | null>(null);
  readonly ariaDescribedBy = input<string | null>(null);

  /** The value to save, on the native `change` of either input, once it is one (or emptied). */
  readonly committed = output<string>();

  private readonly field = inject(FieldShell, { optional: true });
  private readonly idPrefix = `ui-date-time-input-${crypto.randomUUID()}`;
  protected readonly dateId = this.field?.controlId ?? `${this.idPrefix}-date`;
  protected readonly flagId = `${this.idPrefix}-flag`;

  protected readonly reading = computed(() => readDateTime(this.value(), this.kind()));

  /**
   * What the inputs hold. Re-read from `value` only when it changes to something they don't already
   * show, so a write of the component's own doesn't reset what the user is picking.
   */
  protected readonly draft = linkedSignal<{ stored: string; kind: DateTimeKind }, LocalDateTime>({
    source: () => ({ stored: this.value(), kind: this.kind() }),
    computation: ({ stored, kind }, previous) =>
      previous !== undefined &&
      previous.source.kind === kind &&
      targetOf(previous.value, kind) === stored.trim()
        ? previous.value
        : readDateTime(stored, kind).local,
  });

  protected readonly labelledBy = computed(
    () => this.ariaLabelledBy() ?? this.field?.labelId ?? null,
  );
  protected readonly describedBy = computed(() => {
    const ids = [
      this.ariaDescribedBy() ?? this.field?.describedBy() ?? null,
      this.reading().valid ? null : this.flagId,
    ].filter((id) => id !== null);
    return ids.length > 0 ? ids.join(' ') : null;
  });
  protected readonly shownValidity = computed(() =>
    this.reading().valid ? this.validity() : 'invalid',
  );
  protected readonly invalid = computed(
    () => this.shownValidity() === 'invalid' || Boolean(this.field?.error()),
  );
  protected readonly required = computed(() => this.field?.required() ?? false);
  /** A lone date input is named by the label's `for`; without a field it needs a name of its own. */
  protected readonly dateName = computed(() =>
    this.kind() === 'dateTime' || this.labelledBy() === null ? this.labels().date : null,
  );

  protected onDateInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    // Half-typed text (one segment cleared) reads as ''; that isn't "emptied", so leave it alone.
    if (input.validity.badInput) {
      return;
    }
    const date = input.value;
    this.draft.update((draft) => ({ ...draft, date }));
    this.write(this.target('date'));
  }

  protected onTimeInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    // As for the date: a half-typed time is not "no time", which would mean local midnight.
    if (input.validity.badInput) {
      return;
    }
    const time = input.value;
    this.draft.update((draft) => ({ ...draft, time }));
    this.write(this.target('time'));
  }

  protected onChange(from: 'date' | 'time'): void {
    const target = this.target(from);
    if (target !== null) {
      this.committed.emit(target);
    }
  }

  /**
   * What an edit of one input asks for: the value, or '' when the date is emptied; `null` for a
   * time picked while there is no date, which is no value yet.
   */
  private target(from: 'date' | 'time'): string | null {
    const draft = this.draft();
    if (from === 'time' && draft.date === '') {
      return null;
    }
    return targetOf(draft, this.kind());
  }

  private write(target: string | null): void {
    if (target !== null && target !== this.value()) {
      this.value.set(target);
    }
  }
}
