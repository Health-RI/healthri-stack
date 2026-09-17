import type { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { Button, Checkbox, Select, TextField } from '@health-ri/ui';
import { isApiErrorBody } from '../../core/api-error.model';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { ShaclDocumentField } from '../../shared/shacl-document-field/shacl-document-field';
import { SchemaService } from '../schema.service';

@Component({
  selector: 'fdp-schema-editor',
  imports: [RouterLink, ErrorBanner, ShaclDocumentField, Button, Checkbox, Select, TextField],
  templateUrl: './schema-editor.html',
  styleUrl: './schema-editor.scss',
})
export class SchemaEditor {
  private readonly schemaService = inject(SchemaService);
  private readonly router = inject(Router);

  // Only currently-released schemas are valid `extend_schema_ids` targets server-side (see
  // `schema_composition::resolve_current_extends`), which is exactly what this list already is.
  protected readonly existingSchemas = rxResource({
    stream: () => this.schemaService.list(),
  });

  protected readonly label = signal('');
  protected readonly shaclDocument = signal('');
  protected readonly abstractSchema = signal(false);
  protected readonly extendSchemaIds = signal<string[]>([]);

  protected readonly isSubmitting = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected onLabelInput(event: Event): void {
    this.label.set((event.target as HTMLInputElement).value);
  }

  protected onAbstractSchemaChange(event: Event): void {
    this.abstractSchema.set((event.target as HTMLInputElement).checked);
  }

  protected onExtendSchemaIdsChange(event: Event): void {
    const { selectedOptions } = event.target as HTMLSelectElement;
    this.extendSchemaIds.set(Array.from(selectedOptions, (option) => option.value));
  }

  protected submit(): void {
    this.submitError.set(null);

    const label = this.label().trim();
    const shaclDocument = this.shaclDocument().trim();
    if (label.length === 0 || shaclDocument.length === 0) {
      this.submitError.set('Enter both a label and a SHACL document before submitting.');
      return;
    }

    this.isSubmitting.set(true);
    this.schemaService
      .create({
        label,
        shacl_document: shaclDocument,
        abstract_schema: this.abstractSchema(),
        extend_schema_ids: this.extendSchemaIds(),
      })
      .subscribe({
        next: ({ id }) => {
          this.isSubmitting.set(false);
          void this.router.navigate(['/schemas', id, 'draft']);
        },
        error: (error: HttpErrorResponse) => {
          this.isSubmitting.set(false);
          // Schema creation has no ValidationReport path (unlike resource submission) - a
          // failure here is either invalid SHACL/Turtle syntax or a bad extend_schema_ids
          // reference, both reported as AppError's plain `{ error: string }` shape, which is
          // specific and useful enough to show directly rather than a generic fallback.
          this.submitError.set(
            isApiErrorBody(error.error) ? error.error.error : 'Unable to create this schema.',
          );
        },
      });
  }
}
