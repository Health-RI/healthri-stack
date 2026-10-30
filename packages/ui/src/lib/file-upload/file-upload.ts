import { Component, computed, input, output, signal } from '@angular/core';
import { Button } from '../button/button';

/** The file currently attached: just what's shown, not the file itself. */
export interface UploadedFile {
  readonly name: string;
  /** Left out when it isn't known (a file listed by name only), and then not shown. */
  readonly sizeBytes?: number;
}

const BYTES_PER_KILOBYTE = 1024;
const BYTES_PER_MEGABYTE = BYTES_PER_KILOBYTE * BYTES_PER_KILOBYTE;
const PROGRESS_MAX = 100;

/**
 * Choose or drop one file, and show the one that's attached with an upload progress bar and a way
 * to remove it. Purely presentational: it never reads, checks or sends the file. It emits the
 * chosen `File` and leaves everything else to the consumer: which types and how large are allowed
 * (reported back through `error`), the upload itself (reported back through `progress` and `file`),
 * and what removing one means. `accept` is only the file picker's own filter, a convenience and
 * not a check, since a dropped file ignores it.
 *
 * The words (`chooseLabel`, `removeLabel`) are required inputs so they stay the app's to word.
 */
@Component({
  selector: 'ui-file-upload',
  imports: [Button],
  templateUrl: './file-upload.html',
  styleUrl: './file-upload.scss',
})
export class FileUpload {
  readonly label = input.required<string>();
  readonly chooseLabel = input.required<string>();
  readonly removeLabel = input.required<string>();
  /** Media types (or extensions) the file picker offers, e.g. `['application/pdf']`. */
  readonly accept = input<readonly string[]>([]);
  readonly hint = input<string | null>(null);
  readonly error = input<string | null>(null);
  readonly disabled = input(false);
  /** The attached file, or `null` while there is none. */
  readonly file = input<UploadedFile | null>(null);
  /** Upload progress from 0 to 100, or `null` when no upload is running. */
  readonly progress = input<number | null>(null);

  readonly fileSelected = output<File>();
  readonly fileRemoved = output();

  private readonly idPrefix = `ui-file-upload-${crypto.randomUUID()}`;
  protected readonly labelId = `${this.idPrefix}-label`;
  protected readonly chooseId = `${this.idPrefix}-choose`;
  protected readonly hintId = `${this.idPrefix}-hint`;
  protected readonly errorId = `${this.idPrefix}-error`;
  protected readonly progressMax = PROGRESS_MAX;
  protected readonly dragging = signal(false);

  protected readonly acceptAttribute = computed(() => this.accept().join(','));

  protected readonly describedBy = computed(() => {
    const ids = [this.hint() ? this.hintId : null, this.error() ? this.errorId : null].filter(
      (id) => id !== null,
    );
    return ids.length > 0 ? ids.join(' ') : null;
  });

  protected formatSize(sizeBytes: number): string {
    const megabytes = sizeBytes >= BYTES_PER_MEGABYTE;
    const value = megabytes ? sizeBytes / BYTES_PER_MEGABYTE : sizeBytes / BYTES_PER_KILOBYTE;
    return new Intl.NumberFormat(undefined, {
      style: 'unit',
      unit: megabytes ? 'megabyte' : 'kilobyte',
      maximumFractionDigits: 1,
    }).format(value);
  }

  protected onChange(event: Event): void {
    const input = event.target as HTMLInputElement;
    const chosen = input.files?.[0];
    // Cleared so choosing the same file again (after removing it) still fires a change.
    input.value = '';
    if (chosen) {
      this.fileSelected.emit(chosen);
    }
  }

  protected onDragOver(event: DragEvent): void {
    // Cancelling dragover is what makes the element a valid drop target.
    event.preventDefault();
    if (!this.disabled()) {
      this.dragging.set(true);
    }
  }

  protected onDragLeave(): void {
    this.dragging.set(false);
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(false);
    const dropped = event.dataTransfer?.files[0];
    if (dropped && !this.disabled()) {
      this.fileSelected.emit(dropped);
    }
  }
}
