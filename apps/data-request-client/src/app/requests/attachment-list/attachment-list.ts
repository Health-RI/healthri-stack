import { Component, inject, input, signal } from '@angular/core';
import { Banner, Button } from '@health-ri/ui';
import { apiErrorMessage } from '../../core/api-error.model';
import type { AttachmentInfo } from '../../core/request.model';
import { ATTACHMENT_LABELS } from '../attachment.model';
import { AttachmentService } from '../attachment.service';

const DOWNLOAD_FAILED = 'Unable to download this file.';

/** The documents attached to a request, each with a button that downloads it. */
@Component({
  selector: 'dr-attachment-list',
  imports: [Banner, Button],
  templateUrl: './attachment-list.html',
})
export class AttachmentList {
  readonly requestId = input.required<string>();
  readonly attachments = input.required<readonly AttachmentInfo[]>();

  private readonly service = inject(AttachmentService);

  protected readonly labels = ATTACHMENT_LABELS;
  protected readonly error = signal<string | null>(null);

  protected download(attachment: AttachmentInfo): void {
    this.error.set(null);
    this.service.download(this.requestId(), attachment.kind, attachment.file_name).subscribe({
      error: (error: unknown) => this.error.set(apiErrorMessage(error, DOWNLOAD_FAILED)),
    });
  }
}
