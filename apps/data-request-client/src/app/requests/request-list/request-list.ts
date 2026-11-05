import { DatePipe } from '@angular/common';
import { Component, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Banner } from '@health-ri/ui';
import { apiErrorMessage } from '../../core/api-error.model';
import { RequestService } from '../request.service';

const LOAD_FAILED = 'Unable to load your requests.';
const LOAD_ASSIGNED_FAILED = 'Unable to load the requests assigned to you.';

/**
 * A list of requests: the ones the signed-in person made, or, on the route that sets `assigned`
 * (through its route data), the ones assigned to them as provider.
 */
@Component({
  selector: 'dr-request-list',
  imports: [DatePipe, RouterLink, Banner],
  templateUrl: './request-list.html',
})
export class RequestList {
  private readonly requests = inject(RequestService);

  /** Bound from the route's `assigned` data. */
  readonly assigned = input(false);

  protected readonly list = rxResource({
    params: () => ({ assigned: this.assigned() }),
    stream: ({ params }) => (params.assigned ? this.requests.listAssigned() : this.requests.list()),
  });

  protected errorMessage(): string {
    return apiErrorMessage(this.list.error(), this.assigned() ? LOAD_ASSIGNED_FAILED : LOAD_FAILED);
  }
}
