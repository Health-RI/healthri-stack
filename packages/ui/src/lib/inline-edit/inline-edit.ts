import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  inject,
  input,
  model,
  signal,
} from '@angular/core';
import { isComposing } from '../ime-composition';

/** The words of an inline edit; the app's to word. */
export interface InlineEditLabels {
  /** Said after the value on the button that opens the field, e.g. "Edit name". */
  readonly edit: string;
  /** The field's accessible name, e.g. "Name". */
  readonly control: string;
  /** Shown in place of an empty value, e.g. "Add a short description". */
  readonly placeholder: string;
}

/**
 * A value that reads as plain text, with a pencil after it on hover or focus, and turns into its
 * field in the same place on a click (or Enter, since the text is a button); ported from
 * fairdata-form's `inline-edit.js` and `_inline-edit.scss`, where it edits a description's name and
 * short description. Enter (Shift+Enter for a new line in a `multiline` one) or leaving the field
 * commits, after trimming the text; Escape, or leaving with an unchanged or invalid value (an
 * empty or blank `required` one), closes it with the value as it was. Enter on an invalid value
 * keeps the field open and marks it invalid, so the user sees why nothing was saved.
 *
 * The text and the field inherit the type of wherever they stand, so inside an `<h1>` the field is
 * heading-sized and the text doesn't jump when it turns into a field.
 *
 * Purely presentational: a committed change is `valueChange` (a two-way `model`), the consumer's
 * moment to save.
 */
@Component({
  selector: 'ui-inline-edit',
  templateUrl: './inline-edit.html',
  styleUrl: './inline-edit.scss',
})
export class InlineEdit {
  readonly value = model.required<string>();
  readonly labels = input.required<InlineEditLabels>();
  /** A textarea instead of a one-line input. */
  readonly multiline = input(false);
  /** An empty value is invalid, so leaving it empty keeps the old one. */
  readonly required = input(false);
  readonly maxLength = input<number | null>(null);
  /** Shows the value as plain text that doesn't open. */
  readonly disabled = input(false);

  protected readonly open = signal(false);
  /** The text last submitted with Enter was not acceptable; cleared as soon as the user types. */
  protected readonly invalid = signal(false);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  protected start(): void {
    if (this.disabled()) {
      return;
    }
    this.invalid.set(false);
    this.open.set(true);
    this.afterRender((host) => {
      const control = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        '.inline-edit__control',
      );
      control?.focus();
      control?.select();
    });
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (isComposing(event)) {
      return;
    }
    const control = event.target as HTMLInputElement | HTMLTextAreaElement;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.close(true);
    } else if (event.key === 'Enter' && !(this.multiline() && event.shiftKey)) {
      event.preventDefault();
      this.save(control, true);
    }
  }

  /** Leaving the field commits it; after Enter or Escape it is already closed. */
  protected onBlur(event: FocusEvent): void {
    if (this.open()) {
      this.save(event.target as HTMLInputElement | HTMLTextAreaElement, false);
    }
  }

  protected onInput(): void {
    this.invalid.set(false);
  }

  private save(control: HTMLInputElement | HTMLTextAreaElement, keyboard: boolean): void {
    const text = control.value.trim();
    const acceptable = (text !== '' || !this.required()) && control.checkValidity();
    if (!acceptable && keyboard) {
      // Enter on something that cannot be saved: stay, and say so, rather than silently
      // discarding what was typed. Leaving the field (blur) cannot stay open, so it reverts.
      this.invalid.set(true);
      return;
    }
    if (acceptable && text !== this.value()) {
      this.value.set(text);
    }
    this.invalid.set(false);
    this.close(keyboard);
  }

  /** Back to the text; with the keyboard, focus goes back to it too (not when focus left by itself). */
  private close(keyboard: boolean): void {
    this.open.set(false);
    if (keyboard) {
      this.afterRender((host) => host.querySelector<HTMLElement>('.inline-edit__display')?.focus());
    }
  }

  private afterRender(action: (host: HTMLElement) => void): void {
    afterNextRender(() => action(this.host.nativeElement), { injector: this.injector });
  }
}
