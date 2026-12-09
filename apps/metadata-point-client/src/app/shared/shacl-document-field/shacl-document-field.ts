import { Component, ElementRef, model, signal, viewChild } from '@angular/core';
import { TextField } from '@health-ri/ui';

let nextInstanceId = 0;

/**
 * A SHACL Turtle document input: drag-and-drop a file, pick one via a file dialog, or type/paste
 * directly into the textarea — all three write to the same `value`. Used by both `schema-editor`
 * (a brand-new schema's first draft) and `schema-draft-editor` (a later draft on an existing
 * family), which previously duplicated a plain `<textarea>` with no file-input option at all —
 * pasting a real upstream release's SHACL (tens of KB) by hand was the only way in.
 */
@Component({
  selector: 'mdp-shacl-document-field',
  imports: [TextField],
  templateUrl: './shacl-document-field.html',
  styleUrl: './shacl-document-field.scss',
})
export class ShaclDocumentField {
  readonly value = model.required<string>();

  // Own the textarea's `<label for>` association here rather than leaving it to each caller -
  // both callers previously wrapped a plain `<textarea>` in their own `<label>`, which stopped
  // working once the textarea moved one level down into this component's template (the label
  // linter can't see across component boundaries). A per-instance suffix, not a fixed id, in case
  // this ever renders more than once on the same page.
  protected readonly textareaId = `shacl-document-field-${nextInstanceId++}`;

  protected readonly isDraggingOver = signal(false);
  protected readonly fileError = signal<string | null>(null);

  private readonly fileInput = viewChild.required<ElementRef<HTMLInputElement>>('fileInput');

  protected onTextareaInput(event: Event): void {
    this.value.set((event.target as HTMLTextAreaElement).value);
  }

  protected onDragOver(event: DragEvent): void {
    // Required for `drop` to fire at all - a dragover target that never calls preventDefault()
    // tells the browser to reject the drop.
    event.preventDefault();
    this.isDraggingOver.set(true);
  }

  protected onDragLeave(): void {
    this.isDraggingOver.set(false);
  }

  protected onDrop(event: DragEvent): void {
    // Also prevents the browser's own default drop handling (e.g. navigating to the file) -
    // preventDefault() here still applies even though the file list came from a bubbled event
    // whose original target was the textarea, not this dropzone.
    event.preventDefault();
    this.isDraggingOver.set(false);
    const file = event.dataTransfer?.files.item(0);
    if (file) {
      this.readFile(file);
    }
  }

  protected onFileInputChange(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.item(0);
    if (file) {
      this.readFile(file);
    }
    // Otherwise picking the same file twice in a row (e.g. after fixing it externally and
    // re-selecting) wouldn't re-fire `change`.
    input.value = '';
  }

  protected openFilePicker(): void {
    this.fileInput().nativeElement.click();
  }

  private readFile(file: File): void {
    this.fileError.set(null);
    const reader = new FileReader();
    reader.onload = () => this.value.set(reader.result as string);
    reader.onerror = () => this.fileError.set(`Unable to read ${file.name}.`);
    reader.readAsText(file);
  }
}
