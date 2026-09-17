import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Button, TextField } from '@health-ri/ui';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { TargetClassPills } from '../../shared/target-class-pills/target-class-pills';
import { SchemaService } from '../schema.service';

@Component({
  selector: 'fdp-schema-list',
  imports: [RouterLink, DatePipe, ErrorBanner, TargetClassPills, Button, TextField],
  templateUrl: './schema-list.html',
  styleUrl: './schema-list.scss',
})
export class SchemaList {
  private readonly schemaService = inject(SchemaService);

  protected readonly schemas = rxResource({
    stream: () => this.schemaService.list(),
  });

  protected readonly filterText = signal('');

  // Purely client-side, unlike resources' search: the whole list is already loaded, every field
  // worth matching against (label, target classes) is already in memory, and there's no
  // per-property RDF *value* search to delegate to the server here - see `ResourceList`'s own
  // `search` for where that distinction actually matters.
  protected readonly filteredSchemas = computed(() => {
    const list = this.schemas.value() ?? [];
    const term = this.filterText().trim().toLowerCase();
    if (!term) {
      return list;
    }
    return list.filter(
      (schema) =>
        schema.label.toLowerCase().includes(term) ||
        schema.target_classes.some((targetClass) => targetClass.toLowerCase().includes(term)),
    );
  });

  protected onFilterTextInput(event: Event): void {
    this.filterText.set((event.target as HTMLInputElement).value);
  }
}
