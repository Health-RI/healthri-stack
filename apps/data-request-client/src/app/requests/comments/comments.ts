import { DatePipe } from '@angular/common';
import { Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Banner, Button } from '@health-ri/ui';
import { apiErrorMessage } from '../../core/api-error.model';
import { TextQuestion } from '../../shared/text-question';
import { CommentService } from '../comment.service';

const LOAD_FAILED = 'Unable to load the conversation.';
const SEND_FAILED = 'Unable to send this message.';
const AUTHOR_UNKNOWN = 'Unknown';

/** The conversation on a request between its requester and its provider. */
@Component({
  selector: 'dr-comments',
  imports: [DatePipe, Banner, Button, TextQuestion],
  templateUrl: './comments.html',
  styleUrl: './comments.scss',
})
export class Comments {
  readonly requestId = input.required<string>();

  private readonly service = inject(CommentService);

  protected readonly comments = rxResource({
    params: () => ({ id: this.requestId() }),
    stream: ({ params }) => this.service.list(params.id),
  });
  protected readonly draft = signal<string | null>(null);
  protected readonly sending = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly canSend = computed(
    () => !this.sending() && (this.draft()?.trim() ?? '') !== '',
  );
  protected readonly unknownAuthor = AUTHOR_UNKNOWN;

  protected loadError(): string {
    return apiErrorMessage(this.comments.error(), LOAD_FAILED);
  }

  protected send(): void {
    const text = this.draft();
    if (!text || !this.canSend()) {
      return;
    }
    this.sending.set(true);
    this.error.set(null);
    this.service.add(this.requestId(), text).subscribe({
      next: () => {
        this.draft.set(null);
        this.sending.set(false);
        this.comments.reload();
      },
      error: (error: unknown) => {
        this.error.set(apiErrorMessage(error, SEND_FAILED));
        this.sending.set(false);
      },
    });
  }
}
