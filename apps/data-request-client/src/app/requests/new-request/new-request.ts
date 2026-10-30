import { Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { Banner, Button } from '@health-ri/ui';
import { apiErrorMessage } from '../../core/api-error.model';
import { RequestFormService } from '../request-form.service';
import { RequestService } from '../request.service';

const LOOKUP_FAILED = 'Unable to look up this dataset.';
const CREATE_FAILED = 'Unable to start the request.';

/**
 * Where a link from the catalogue lands: `/requests/new?dataset=<iri>`. It asks the server what the
 * catalog says about the dataset, shows its title (or says it is unknown), and starts the request
 * when asked, rather than on arrival, so reloading the page can't start a second one.
 */
@Component({
  selector: 'dr-new-request',
  imports: [Banner, Button],
  templateUrl: './new-request.html',
})
export class NewRequest {
  /** Bound from the `dataset` query parameter. */
  readonly dataset = input<string>();

  private readonly forms = inject(RequestFormService);
  private readonly requests = inject(RequestService);
  private readonly router = inject(Router);

  protected readonly identifier = computed(() => this.forms.datasetIdentifier(this.dataset()));
  protected readonly resolved = rxResource({
    params: () => this.identifier() ?? undefined,
    stream: ({ params }) => this.requests.resolveDataset(params),
  });
  protected readonly starting = signal(false);
  protected readonly error = signal<string | null>(null);

  protected lookupError(): string {
    return apiErrorMessage(this.resolved.error(), LOOKUP_FAILED);
  }

  protected start(): void {
    const identifier = this.identifier();
    if (!identifier) {
      return;
    }
    this.starting.set(true);
    this.error.set(null);
    this.requests.create(identifier).subscribe({
      next: (request) => void this.router.navigate(['/requests', request.id], { replaceUrl: true }),
      error: (error: unknown) => {
        this.error.set(apiErrorMessage(error, CREATE_FAILED));
        this.starting.set(false);
      },
    });
  }
}
