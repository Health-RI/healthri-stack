import { Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Banner, Button } from '@health-ri/ui';
import { apiErrorMessage } from '../../core/api-error.model';
import { RequestFormService } from '../request-form.service';
import { RequestService } from '../request.service';

const CREATE_FAILED = 'Unable to start the request.';

/**
 * Where a link from the catalogue lands: `/requests/new?dataset=<iri>&title=<title>`. It says which
 * dataset is being requested and starts the request when asked, rather than on arrival, so
 * reloading the page can't start a second one.
 */
@Component({
  selector: 'dr-new-request',
  imports: [Banner, Button],
  templateUrl: './new-request.html',
})
export class NewRequest {
  /** Bound from the `dataset` query parameter. */
  readonly dataset = input<string>();
  /** Bound from the `title` query parameter. */
  readonly title = input<string>();

  private readonly forms = inject(RequestFormService);
  private readonly requests = inject(RequestService);
  private readonly router = inject(Router);

  protected readonly target = computed(() =>
    this.forms.datasetFromParams(this.dataset(), this.title()),
  );
  protected readonly starting = signal(false);
  protected readonly error = signal<string | null>(null);

  protected start(): void {
    const target = this.target();
    if (!target) {
      return;
    }
    this.starting.set(true);
    this.error.set(null);
    this.requests.create(target).subscribe({
      next: (request) => void this.router.navigate(['/requests', request.id], { replaceUrl: true }),
      error: (error: unknown) => {
        this.error.set(apiErrorMessage(error, CREATE_FAILED));
        this.starting.set(false);
      },
    });
  }
}
