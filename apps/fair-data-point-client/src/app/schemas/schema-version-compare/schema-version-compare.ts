import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { Select } from '@health-ri/ui';
import { of } from 'rxjs';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { GraphDiffView } from '../../shared/graph-diff-view/graph-diff-view';
import { SchemaService } from '../schema.service';

interface VersionSelection {
  from: string;
  to: string;
}

/**
 * Lets the user pick any two of a schema family's released versions and see the structural diff
 * between them (see the server's `shacl_validation::diff` and `GET /schema-version-diff`) — not
 * just a draft against the current latest, which `schema-versions`' release flow already covers.
 * `from`/`to` are optional query params so a specific comparison is bookmarkable/shareable.
 */
@Component({
  selector: 'fdp-schema-version-compare',
  imports: [RouterLink, ErrorBanner, GraphDiffView, Select],
  templateUrl: './schema-version-compare.html',
  styleUrl: './schema-version-compare.scss',
})
export class SchemaVersionCompare {
  // schemaId from the route param, from/to from optional query params - all bound the same way
  // via `withComponentInputBinding()`.
  readonly schemaId = input.required<string>();
  readonly from = input<string>();
  readonly to = input<string>();

  private readonly schemaService = inject(SchemaService);
  private readonly router = inject(Router);

  protected readonly versions = rxResource({
    params: () => ({ schemaId: this.schemaId() }),
    stream: ({ params }) => this.schemaService.listVersions(params.schemaId),
  });

  // The API returns versions oldest-first - reversed here so index 0 is the most recent, matching
  // schema-versions' own display order and this page's "most recent vs. the one before it" default.
  protected readonly versionsDescending = computed(() =>
    [...(this.versions.value() ?? [])].reverse(),
  );

  // Both fields live in one linkedSignal, not two independent ones - `diff` below reads both
  // together to build its request params, and two separate signals each recomputing their own
  // default off `versionsDescending()` can each write independently, which risks `diff` briefly
  // observing (and fetching against) a half-updated combination.
  protected readonly selection = linkedSignal<VersionSelection>(() => ({
    from: this.from() ?? this.versionsDescending()[1]?.version ?? '',
    to: this.to() ?? this.versionsDescending()[0]?.version ?? '',
  }));

  protected readonly fromVersion = computed(() => this.selection().from);
  protected readonly toVersion = computed(() => this.selection().to);

  protected readonly diff = rxResource({
    params: () => {
      const { from, to } = this.selection();
      return from.length === 0 || to.length === 0 ? null : { from, to };
    },
    stream: ({ params }) =>
      params === null
        ? of(null)
        : this.schemaService.compareVersions(this.schemaId(), params.from, params.to),
  });

  protected onFromChange(event: Event): void {
    this.setVersion('from', (event.target as HTMLSelectElement).value);
  }

  protected onToChange(event: Event): void {
    this.setVersion('to', (event.target as HTMLSelectElement).value);
  }

  private setVersion(which: keyof VersionSelection, version: string): void {
    const next = { ...this.selection(), [which]: version };
    this.selection.set(next);
    // Keeps the URL in sync with the pickers, so a specific comparison stays bookmarkable/
    // shareable rather than only living in this page's local state.
    void this.router.navigate([], {
      queryParams: next,
      queryParamsHandling: 'merge',
    });
  }
}
