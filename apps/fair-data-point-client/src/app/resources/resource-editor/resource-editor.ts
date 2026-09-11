import type { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { of } from 'rxjs';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { ResourceService } from '../resource.service';
import { type ValidationReport, isValidationReport } from '../validation-report.model';

@Component({
  selector: 'fdp-resource-editor',
  imports: [RouterLink, ErrorBanner],
  templateUrl: './resource-editor.html',
  styleUrl: './resource-editor.scss',
})
export class ResourceEditor {
  readonly schemaId = input.required<string>();
  // Absent on the 'create' route, present on the 'edit' route (withComponentInputBinding only
  // sets an input when the matched route actually has that param) - this is what tells the two
  // modes apart, not a separate flag.
  readonly id = input<string>();

  private readonly resourceService = inject(ResourceService);
  private readonly router = inject(Router);

  protected readonly isEditMode = computed(() => this.id() !== undefined);

  protected readonly existingResource = rxResource({
    params: () => {
      const id = this.id();
      return id === undefined ? null : { id };
    },
    stream: ({ params }) =>
      params === null ? of(null) : this.resourceService.getRdfDocument(params.id),
  });

  // Prefills from the loaded resource in edit mode (once); stays writable afterwards so the
  // user's own edits aren't overwritten on every unrelated re-render - linkedSignal only
  // recomputes when existingResource.value() itself changes, which happens exactly once here.
  protected readonly turtleText = linkedSignal(() => this.existingResource.value() ?? '');

  protected readonly isSubmitting = signal(false);
  protected readonly validationReport = signal<ValidationReport | null>(null);
  protected readonly submitError = signal<string | null>(null);

  protected onTurtleInput(event: Event): void {
    this.turtleText.set((event.target as HTMLTextAreaElement).value);
    // Stale feedback from a previous attempt no longer applies once the text has changed.
    this.validationReport.set(null);
    this.submitError.set(null);
  }

  protected submit(): void {
    this.validationReport.set(null);
    this.submitError.set(null);

    const turtle = this.turtleText();
    // Empty (or whitespace-only) Turtle has zero triples, so it vacuously satisfies any SHACL
    // shape - the server has nothing to check it against, not "nothing wrong with it". Caught
    // here rather than relying on that, since the alternative is a resource stored with no
    // actual content and no way to tell that apart from "still loading" without this guard.
    if (turtle.trim().length === 0) {
      this.submitError.set('Enter some Turtle before submitting.');
      return;
    }

    this.isSubmitting.set(true);
    const existingId = this.id();

    if (existingId !== undefined) {
      this.resourceService.update(existingId, turtle).subscribe({
        next: () => this.onSubmitSuccess(existingId),
        error: (error: HttpErrorResponse) =>
          this.onSubmitError(error, 'Unable to update this resource.'),
      });
    } else {
      this.resourceService.submit(this.schemaId(), turtle).subscribe({
        next: ({ id }) => this.onSubmitSuccess(id),
        error: (error: HttpErrorResponse) =>
          this.onSubmitError(error, 'Unable to submit this resource.'),
      });
    }
  }

  private onSubmitSuccess(resourceId: string): void {
    this.isSubmitting.set(false);
    void this.router.navigate(['/schemas', this.schemaId(), 'resources', resourceId]);
  }

  private onSubmitError(error: HttpErrorResponse, fallbackMessage: string): void {
    this.isSubmitting.set(false);
    if (error.status === 422 && isValidationReport(error.error)) {
      this.validationReport.set(error.error);
    } else {
      this.submitError.set(fallbackMessage);
    }
  }
}
