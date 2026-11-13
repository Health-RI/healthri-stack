import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { Banner, Select } from '@health-ri/ui';
import { of } from 'rxjs';
import { GraphDiffView } from '../../shared/graph-diff-view/graph-diff-view';
import { SchemaService } from '../schema.service';

/** How many of a family's newest versions the pickers offer: the most one request can give. */
const VERSIONS_OFFERED = 100;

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
  imports: [RouterLink, Banner, GraphDiffView, Select],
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

  /**
   * The newest versions, up to one page of the most the server gives (it pages every list). A
   * family with more has its older versions reachable by the `from`/`to` in the URL, which are
   * added to the choices below.
   */
  protected readonly versions = rxResource({
    params: () => ({ schemaId: this.schemaId() }),
    stream: ({ params }) =>
      this.schemaService.listVersions(params.schemaId, { pageSize: VERSIONS_OFFERED }),
  });

  // The server lists newest first, so index 0 is the most recent: the default "to", with the one
  // before it as the default "from".
  private readonly versionNumbers = computed(
    () => this.versions.value()?.items.map((version) => version.version) ?? [],
  );

  /** How many versions the family has beyond the ones offered, for the note saying so. */
  protected readonly versionsNotOffered = computed(() => {
    const page = this.versions.value();
    return page === undefined ? 0 : Math.max(0, page.total - page.items.length);
  });

  // Both fields live in one linkedSignal, not two independent ones - `diff` below reads both
  // together to build its request params, and two separate signals each recomputing their own
  // default off `versionNumbers()` can each write independently, which risks `diff` briefly
  // observing (and fetching against) a half-updated combination.
  protected readonly selection = linkedSignal<VersionSelection>(() => ({
    from: this.from() ?? this.versionNumbers()[1] ?? '',
    to: this.to() ?? this.versionNumbers()[0] ?? '',
  }));

  protected readonly fromVersion = computed(() => this.selection().from);
  protected readonly toVersion = computed(() => this.selection().to);

  /** Each picker's choices: the versions offered, and the chosen one when it is an older one. */
  protected readonly fromChoices = computed(() => this.choicesWith(this.fromVersion()));
  protected readonly toChoices = computed(() => this.choicesWith(this.toVersion()));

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

  private choicesWith(chosen: string): string[] {
    const offered = this.versionNumbers();
    return chosen === '' || offered.includes(chosen) ? offered : [...offered, chosen];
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
