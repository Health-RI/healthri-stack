import { Component, computed, inject, input, linkedSignal, model, output } from '@angular/core';
import { ControlState, type ControlValidity } from '../control-state/control-state';
import { FieldShell } from '../field-shell/field-shell';
import { Select } from '../select/select';
import { TextField } from '../text-field/text-field';
import {
  DURATION_UNITS,
  type DurationUnit,
  formatDuration,
  parseDuration,
  readDuration,
} from './duration';

/** The words of the duration control; the app's to word. */
export interface DurationInputLabels {
  /** The number input's accessible name, e.g. "Number". */
  readonly number: string;
  /** The period select's accessible name, e.g. "Period". */
  readonly period: string;
  /** The select's empty choice, e.g. "Choose a period". */
  readonly choosePeriod: string;
  /** Each period's name, e.g. `{ months: 'months', ... }`. */
  readonly units: Readonly<Record<DurationUnit, string>>;
  /** Said before the code, e.g. "Stored as" (P3M). */
  readonly storedAs: string;
  /** Shown when the stored text is not a duration at all, e.g. "This is not a valid duration." */
  readonly notADuration: string;
}

/** What the two inputs hold, which may not be a duration yet (a number without a period). */
interface DurationDraft {
  readonly number: string;
  readonly unit: DurationUnit | '';
  /** The user changed an input since the value was last read in. */
  readonly edited: boolean;
}

function draftOf(code: string): DurationDraft {
  const parts = parseDuration(code);
  return parts
    ? { number: String(parts.number), unit: parts.unit, edited: false }
    : { number: '', unit: '', edited: false };
}

/** The code the inputs make, or `null` while they don't make one yet. */
function codeOf(draft: DurationDraft): string | null {
  if (draft.unit === '' || draft.number.trim() === '') {
    return null;
  }
  return formatDuration(Number(draft.number), draft.unit);
}

/** Whether the inputs already show `code`, so a new `value` needs no re-read (2 weeks is P14D). */
function shows(draft: DurationDraft, code: string): boolean {
  const text = code.trim();
  return text === '' ? draft.number.trim() === '' : codeOf(draft) === text;
}

/**
 * An `xsd:duration` entered as a whole number and a period (3 months), never as its code; ported
 * from fairdata-form's `widgets/duration.html` and `duration-input.js`. The value (`value`, a
 * two-way `model`) is the canonical ISO 8601 code (`P3M`), shown in a small badge beside the inputs
 * as the user types, so the person who knows the code sees what is stored.
 *
 * - An incomplete pair (a number without a period, a period without a number, 0, 2.5) is not a
 *   duration yet: `value` doesn't change. Emptying the number empties the value.
 * - A stored code the control can't show as one period (`P1M15D`) leaves both inputs empty and
 *   shows only its code; entering a number and a period replaces it.
 * - Store-then-flag: stored text that is no duration at all is kept, shown in the badge in red
 *   with a message, and the controls are marked invalid. Nothing is thrown away.
 *
 * `value` follows every keystroke; `committed` fires on the native `change` (a blur, a spinner
 * click, a period chosen) with the code to save, which is when an autosave would save. Waiting
 * between spinner clicks, and saving at all, stay the consumer's.
 *
 * Inside a `FieldShell` the number input takes the shell's control id (so its label focuses it)
 * and the group is named by the label and described by the description, help and error.
 */
@Component({
  selector: 'ui-duration-input',
  imports: [ControlState, Select, TextField],
  templateUrl: './duration-input.html',
  styleUrl: './duration-input.scss',
  host: {
    role: 'group',
    '[attr.aria-labelledby]': 'labelledBy()',
    '[attr.aria-describedby]': 'describedBy()',
  },
})
export class DurationInput {
  /** The ISO 8601 code, e.g. `P3M`; empty for no duration. */
  readonly value = model('');
  readonly labels = input.required<DurationInputLabels>();
  readonly disabled = input(false);
  /** The stored value's validity, drawn inside the controls (see `ControlState`). */
  readonly validity = input<ControlValidity | null>(null);
  /** A save of this field is in flight: a spinner in the number input. */
  readonly saving = input(false);
  /** The id of the element naming the group, when it is not inside a `FieldShell`. */
  readonly ariaLabelledBy = input<string | null>(null);
  readonly ariaDescribedBy = input<string | null>(null);

  /** The code to save, on the native `change` of either input, once it is one (or emptied). */
  readonly committed = output<string>();

  private readonly field = inject(FieldShell, { optional: true });
  private readonly idPrefix = `ui-duration-input-${crypto.randomUUID()}`;
  protected readonly numberId = this.field?.controlId ?? `${this.idPrefix}-number`;
  protected readonly flagId = `${this.idPrefix}-flag`;
  protected readonly units = DURATION_UNITS;

  protected readonly reading = computed(() => readDuration(this.value()));

  protected readonly draft = linkedSignal<string, DurationDraft>({
    source: this.value,
    computation: (code, previous) =>
      previous !== undefined && shows(previous.value, code) ? previous.value : draftOf(code),
  });

  /**
   * The code in the badge: the stored one until the user edits (`P1Y2M` stays `P1Y2M`, not the
   * `P14M` its 14 months would make), then the one the inputs make, hidden while they make none.
   */
  protected readonly badge = computed(() => {
    const draft = this.draft();
    return draft.edited ? (codeOf(draft) ?? '') : this.value().trim();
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

  protected onNumberInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    // Half-typed text a number input can't hold ("1e") reads as ''; that isn't "emptied".
    if (input.validity.badInput) {
      return;
    }
    this.draft.update((draft) => ({ ...draft, number: input.value, edited: true }));
    this.write(this.numberTarget());
  }

  protected onNumberChange(): void {
    this.commit(this.numberTarget());
  }

  protected onUnitChange(event: Event): void {
    const unit = (event.target as HTMLSelectElement).value as DurationUnit | '';
    this.draft.update((draft) => ({ ...draft, unit, edited: true }));
    const code = codeOf(this.draft());
    this.write(code);
    this.commit(code);
  }

  /** What the number input asks for: the code, '' when emptied, `null` while incomplete. */
  private numberTarget(): string | null {
    const draft = this.draft();
    return draft.number.trim() === '' ? '' : codeOf(draft);
  }

  private write(target: string | null): void {
    if (target !== null && target !== this.value()) {
      this.value.set(target);
    }
  }

  private commit(target: string | null): void {
    if (target !== null) {
      this.committed.emit(target);
    }
  }
}
