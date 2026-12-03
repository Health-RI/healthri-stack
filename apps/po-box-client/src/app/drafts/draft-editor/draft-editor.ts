import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { Button, FormField, FormFieldControl, TextField } from '@health-ri/ui';
import type { Draft, FieldSpec, Template } from '../../core/chat.model';
import { DraftEditing, MAX_TITLE_CHARS } from '../../core/draft-editing.service';
import type { DraftForm } from '../../core/draft-editing.service';

/**
 * The form that edits one draft by hand: a title and one control per field of its template.
 * Nothing changes until the person presses Save, which emits the edited draft; Cancel emits
 * nothing but `cancelled`. Turning the form into a draft is `DraftEditing`'s job.
 */
@Component({
  selector: 'pob-draft-editor',
  imports: [Button, FormField, FormFieldControl, TextField],
  templateUrl: './draft-editor.html',
  styleUrl: './draft-editor.scss',
})
export class DraftEditor {
  private readonly editing = inject(DraftEditing);

  readonly draft = input.required<Draft>();
  readonly template = input.required<Template>();

  readonly saved = output<Draft>();
  readonly cancelled = output();

  protected readonly maxTitleChars = MAX_TITLE_CHARS;

  /** What is typed so far; starts from the draft, and again if a different draft is passed in. */
  protected readonly form = linkedSignal<DraftForm>(() =>
    this.editing.formOf(this.draft(), this.template()),
  );

  protected readonly titleProblem = computed(() => this.editing.titleProblem(this.form().title));

  protected valueOf(spec: FieldSpec): string {
    return this.form().values.get(spec.key) ?? '';
  }

  protected hintOf(spec: FieldSpec): string {
    return this.editing.hintOf(spec);
  }

  protected isOneLine(spec: FieldSpec): boolean {
    return this.editing.isOneLine(spec);
  }

  protected setTitle(event: Event): void {
    const title = (event.target as HTMLInputElement).value;
    this.form.update((form) => ({ ...form, title }));
  }

  protected setValue(spec: FieldSpec, event: Event): void {
    const value = (event.target as HTMLInputElement | HTMLTextAreaElement).value;
    this.form.update((form) => ({ ...form, values: new Map(form.values).set(spec.key, value) }));
  }

  protected save(): void {
    if (this.titleProblem() !== null) {
      return;
    }
    this.saved.emit(this.editing.draftFrom(this.draft(), this.template(), this.form()));
  }
}
