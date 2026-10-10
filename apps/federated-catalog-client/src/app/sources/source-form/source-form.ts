import {
  Component,
  ElementRef,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import type { Observable } from 'rxjs';
import { Button, Checkbox, Select, TextField } from '@health-ri/ui';
import { apiErrorMessage } from '../../core/api-error.model';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { SOURCE_KINDS, SourceKindLabel, type Source, type SourceKind } from '../source.model';
import { SourceFormService } from '../source-form.service';
import { SourceService } from '../source.service';

/** Adds a source, or edits `source` when one is given. */
@Component({
  selector: 'fc-source-form',
  imports: [Button, Checkbox, Select, TextField, ErrorBanner],
  templateUrl: './source-form.html',
  styleUrl: './source-form.scss',
})
export class SourceForm {
  readonly source = input<Source | null>(null);
  readonly saved = output();
  readonly cancelled = output();

  protected readonly kinds = SOURCE_KINDS;
  protected readonly kindLabel = SourceKindLabel;

  private readonly forms = inject(SourceFormService);
  private readonly sources = inject(SourceService);
  private readonly form = viewChild<ElementRef<HTMLFormElement>>('sourceForm');

  protected readonly draft = linkedSignal(() => {
    const source = this.source();
    return source ? this.forms.fromSource(source) : this.forms.empty();
  });
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected onLabelInput(event: Event): void {
    this.draft.update((draft) => ({ ...draft, label: (event.target as HTMLInputElement).value }));
  }

  protected onKindChange(event: Event): void {
    const kind = (event.target as HTMLSelectElement).value as SourceKind;
    this.draft.update((draft) => ({ ...draft, kind }));
  }

  protected onBaseUrlInput(event: Event): void {
    const baseUrl = (event.target as HTMLInputElement).value;
    this.draft.update((draft) => this.forms.withBaseUrl(draft, baseUrl));
  }

  protected onEndpointInput(event: Event): void {
    const sparqlEndpointUrl = (event.target as HTMLInputElement).value;
    this.draft.update((draft) => ({ ...draft, sparql_endpoint_url: sparqlEndpointUrl }));
  }

  protected onActiveChange(event: Event): void {
    const active = (event.target as HTMLInputElement).checked;
    this.draft.update((draft) => ({ ...draft, active }));
  }

  protected save(): void {
    if (!this.form()?.nativeElement.reportValidity()) {
      return;
    }
    const payload = this.forms.toPayload(this.draft());
    const existing = this.source();
    const request: Observable<unknown> = existing
      ? this.sources.update(existing.id, payload)
      : this.sources.create(payload);

    this.saving.set(true);
    this.error.set(null);
    request.subscribe({
      next: () => {
        this.saving.set(false);
        this.saved.emit();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error, 'Unable to save the source.'));
      },
    });
  }
}
