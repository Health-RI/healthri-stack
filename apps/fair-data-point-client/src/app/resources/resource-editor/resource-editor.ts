import type { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import type { PropertyValues } from '@health-ri/shacl-form';
import { parsePropertyShapes, valuesFromRdf, valuesToRdf } from '@health-ri/shacl-form';
import { of } from 'rxjs';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { SchemaService } from '../../schemas/schema.service';
import { PropertyField } from '../property-field/property-field';
import { ResourceService } from '../resource.service';
import { type ValidationReport, isValidationReport } from '../validation-report.model';

@Component({
  selector: 'fdp-resource-editor',
  imports: [RouterLink, ErrorBanner, PropertyField],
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
  private readonly schemaService = inject(SchemaService);
  private readonly router = inject(Router);

  protected readonly isEditMode = computed(() => this.id() !== undefined);

  protected readonly schemaSummary = rxResource({
    params: () => ({ schemaId: this.schemaId() }),
    stream: ({ params }) => this.schemaService.get(params.schemaId),
  });

  protected readonly shaclDocument = rxResource({
    params: () => ({ schemaId: this.schemaId() }),
    stream: ({ params }) => this.schemaService.getEffectiveShaclDocument(params.schemaId),
  });

  protected readonly existingResource = rxResource({
    params: () => {
      const id = this.id();
      return id === undefined ? null : { id };
    },
    stream: ({ params }) =>
      params === null ? of(null) : this.resourceService.getRdfDocument(params.id),
  });

  // Only currently-released schemas have a target class this generated form can key on -
  // `target_classes` mirrors this schema's own JSON summary field.
  protected readonly targetClass = computed(
    () => this.schemaSummary.value()?.target_classes[0] ?? null,
  );

  protected readonly propertyShapes = computed(() => {
    const shacl = this.shaclDocument.value();
    const targetClass = this.targetClass();
    return shacl === undefined || targetClass === null
      ? undefined
      : parsePropertyShapes(shacl, [targetClass]);
  });

  // Minted once per component instance, not inside a computed - a new resource's identity must
  // stay stable across re-renders, not get re-minted every time a dependency happens to change.
  private readonly newSubjectIri = `urn:uuid:${crypto.randomUUID()}`;

  protected readonly prefill = computed(() => {
    const shapes = this.propertyShapes();
    const targetClass = this.targetClass();
    if (shapes === undefined || targetClass === null) {
      return undefined;
    }
    if (!this.isEditMode()) {
      return { subject: this.newSubjectIri, values: {} as PropertyValues };
    }
    const turtle = this.existingResource.value();
    if (turtle === undefined || turtle === null) {
      return undefined;
    }
    return (
      valuesFromRdf(turtle, targetClass, shapes) ?? { subject: this.newSubjectIri, values: {} }
    );
  });

  // Prefills once from the loaded resource (or starts empty in create mode), then stays writable
  // for the user's own edits - same `linkedSignal` pattern as the previous plain-textarea version.
  protected readonly values = linkedSignal<PropertyValues>(() => this.prefill()?.values ?? {});

  protected readonly useRawTurtle = signal(false);
  protected readonly rawTurtleText = signal('');

  protected readonly isSubmitting = signal(false);
  protected readonly validationReport = signal<ValidationReport | null>(null);
  protected readonly submitError = signal<string | null>(null);

  protected onFieldValuesChange(path: string, next: string[]): void {
    this.values.set({ ...this.values(), [path]: next });
    this.validationReport.set(null);
    this.submitError.set(null);
  }

  protected onRawTurtleInput(event: Event): void {
    this.rawTurtleText.set((event.target as HTMLTextAreaElement).value);
    this.validationReport.set(null);
    this.submitError.set(null);
  }

  /**
   * Escape hatch for whatever a real schema does that this generated form can't yet express
   * (see `@health-ri/shacl-form`'s README for what's deferred) - pre-fills the raw-Turtle textarea
   * from the generated document so switching over doesn't lose anything already entered.
   */
  protected switchToRawTurtle(): void {
    const generated = this.currentGeneratedTurtle();
    if (generated !== null) {
      this.rawTurtleText.set(generated);
    }
    this.useRawTurtle.set(true);
  }

  private currentGeneratedTurtle(): string | null {
    const shapes = this.propertyShapes();
    const targetClass = this.targetClass();
    const prefill = this.prefill();
    if (shapes === undefined || targetClass === null || prefill === undefined) {
      return null;
    }
    return valuesToRdf(prefill.subject, targetClass, shapes, this.values());
  }

  protected submit(): void {
    this.submitError.set(null);
    this.validationReport.set(null);

    let turtle: string;
    if (this.useRawTurtle()) {
      // Empty (or whitespace-only) Turtle has zero triples, so it vacuously satisfies any SHACL
      // shape - the server has nothing to check it against, not "nothing wrong with it".
      const rawTurtle = this.rawTurtleText();
      if (rawTurtle.trim().length === 0) {
        this.submitError.set('Enter some Turtle before submitting.');
        return;
      }
      turtle = rawTurtle;
    } else {
      const generated = this.currentGeneratedTurtle();
      if (generated === null) {
        // Shapes/target class not loaded yet - the submit button is disabled until they are.
        return;
      }
      // Unlike raw Turtle, the generated document always has at least the `rdf:type` triple, so
      // there's no equivalent "reject a vacuously empty submission" check to make here - a
      // required property left blank is now something the server's real SHACL validation (with
      // per-field `sh:minCount`) reports precisely via a `ValidationReport`, which is more useful
      // than a generic client-side guess.
      turtle = generated;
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
