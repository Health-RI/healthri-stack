import { Component, computed, inject, input } from '@angular/core';
import type { Request } from '../../core/request.model';
import { AttachmentList } from '../attachment-list/attachment-list';
import { RequestFormService } from '../request-form.service';

/** A request as a read-only list of its questions and answers, section by section. */
@Component({
  selector: 'dr-request-summary',
  imports: [AttachmentList],
  templateUrl: './request-summary.html',
  styleUrl: './request-summary.scss',
})
export class RequestSummary {
  readonly request = input.required<Request>();

  private readonly forms = inject(RequestFormService);

  protected readonly sections = computed(() => this.forms.summarize(this.request()));
}
