import { DatePipe } from '@angular/common';
import { Component, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Banner } from '@health-ri/ui';
import { apiErrorMessage } from '../../core/api-error.model';
import { RequestService } from '../request.service';

const LOAD_FAILED = 'Unable to load your requests.';

/** The requests the signed-in person has made. */
@Component({
  selector: 'dr-request-list',
  imports: [DatePipe, RouterLink, Banner],
  templateUrl: './request-list.html',
})
export class RequestList {
  private readonly requests = inject(RequestService);

  protected readonly list = rxResource({ stream: () => this.requests.list() });

  protected errorMessage(): string {
    return apiErrorMessage(this.list.error(), LOAD_FAILED);
  }
}
