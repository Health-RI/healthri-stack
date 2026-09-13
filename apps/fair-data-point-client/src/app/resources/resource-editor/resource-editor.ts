import type { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  type ElementRef,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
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

  // The `<form>` wrapping every field - see its own template comment for why this exists
  // (native constraint validation, e.g. the "uri" widget's `type="url"`, only ever runs via a
  // form's `reportValidity()`, and there's no other convenient way to check every field's
  // constraint at once). A *string* template-variable locator - unlike a component/directive
  // locator - always resolves to an `ElementRef`, never the native element directly, regardless
  // of the type parameter given.
  private readonly resourceForm = viewChild<ElementRef<HTMLFormElement>>('resourceForm');

  protected readonly isSubmitting = signal(false);
  protected readonly isValidating = signal(false);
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

  /**
   * The Turtle either mode would actually submit right now, or `null` if it can't be built yet
   * (or fails the form's own native constraint validation - e.g. the "uri" widget's `type="url"`,
   * see `reportValidity`'s doc comment on the template) - shared by `submit` and `checkValidity`
   * so neither the raw-vs-generated branching nor this guard is duplicated between a real
   * submission and a dry-run check of the exact same content.
   */
  private resolveTurtle(): string | null {
    // Reports (and focuses) the first invalid control itself via the browser's own accessible
    // UI - nothing further to surface here beyond bailing out before any request is made.
    if (this.resourceForm()?.nativeElement.reportValidity() === false) {
      return null;
    }
    if (this.useRawTurtle()) {
      // Empty (or whitespace-only) Turtle has zero triples, so it vacuously satisfies any SHACL
      // shape - the server has nothing to check it against, not "nothing wrong with it".
      const rawTurtle = this.rawTurtleText();
      if (rawTurtle.trim().length === 0) {
        this.submitError.set('Enter some Turtle before submitting.');
        return null;
      }
      return rawTurtle;
    }
    // Unlike raw Turtle, the generated document always has at least the `rdf:type` triple, so
    // there's no equivalent "reject a vacuously empty submission" check to make here - a
    // required property left blank is something the server's real SHACL validation (with
    // per-field `sh:minCount`) reports precisely via a `ValidationReport`, which is more useful
    // than a generic client-side guess.
    return this.currentGeneratedTurtle();
  }

  /**
   * Dry-runs the same SHACL check `submit`/`update` perform server-side, with no side effect -
   * nothing is persisted or indexed either way, and a non-conforming result renders the exact
   * same violations list a failed real submission would, just without leaving the user to
   * guess by actually submitting first.
   */
  protected checkValidity(): void {
    this.submitError.set(null);
    this.validationReport.set(null);

    const turtle = this.resolveTurtle();
    if (turtle === null) {
      return;
    }

    this.isValidating.set(true);
    this.resourceService.validate(this.schemaId(), turtle).subscribe({
      next: (report) => {
        this.isValidating.set(false);
        this.validationReport.set(report);
      },
      error: () => {
        this.isValidating.set(false);
        this.submitError.set('Unable to check this resource.');
      },
    });
  }

  protected submit(): void {
    this.submitError.set(null);
    this.validationReport.set(null);

    const turtle = this.resolveTurtle();
    if (turtle === null) {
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
