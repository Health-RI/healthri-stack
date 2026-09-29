import type { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, input, output, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Button } from '@health-ri/ui';
import { map, of } from 'rxjs';
import { SchemaService } from '../../schemas/schema.service';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import type { SchemaLink } from '../resource.model';
import { ResourceService } from '../resource.service';

/**
 * One schema family a resource is currently linked to, plus — once that family's current-latest
 * released version has moved past the one this link is pinned to — whether the resource's stored
 * document still conforms to that newer version and, if so, an "Upgrade" action. Split out from
 * `resource-detail` because each link needs its own `rxResource`s (the latest-version lookup, and
 * the conditional conformance check), which only works one per component instance, not inside the
 * `@for` loop over a resource's (variable-length) `schema_links` directly.
 */
@Component({
  selector: 'fdp-resource-schema-link',
  imports: [RouterLink, Button, ErrorBanner],
  templateUrl: './resource-schema-link.html',
  styleUrl: './resource-schema-link.scss',
})
export class ResourceSchemaLink {
  readonly resourceId = input.required<string>();
  readonly link = input.required<SchemaLink>();
  // `undefined` while the resource's own RDF document is still loading (or failed to load) — the
  // conformance check below waits for it rather than firing against an incomplete document.
  readonly rdfDocument = input<string>();
  readonly canEdit = input(false);

  readonly unlink = output<string>();
  // Emitted once the upgrade actually lands, so the parent reloads the resource (and thereby this
  // component's own `link` input refreshes to the new version).
  readonly upgraded = output();

  private readonly schemaService = inject(SchemaService);
  private readonly resourceService = inject(ResourceService);

  protected readonly latestSchema = rxResource({
    params: () => ({ schemaId: this.link().schema_id }),
    stream: ({ params }) => this.schemaService.get(params.schemaId),
  });

  protected readonly newerVersionAvailable = computed(() => {
    const latest = this.latestSchema.value();
    return latest !== undefined && latest.version !== this.link().version;
  });

  // Only fetched once a newer version is actually known to exist and the resource's own document
  // has loaded — no point dry-running a validation against the version already linked, and
  // nothing to validate before the document itself is available.
  protected readonly conformance = rxResource({
    params: () => {
      const document = this.rdfDocument();
      if (!this.newerVersionAvailable() || document === undefined) {
        return null;
      }
      return { schemaId: this.link().schema_id, document };
    },
    stream: ({ params }) =>
      params === null
        ? of(null)
        : this.resourceService
            .validate([params.schemaId], params.document)
            .pipe(map((results) => results[0] ?? null)),
  });

  protected readonly isUpgrading = signal(false);
  protected readonly upgradeError = signal<string | null>(null);

  /**
   * Re-links to the family's current-latest version — `ResourceService.linkSchema` re-validates
   * and swaps the link atomically server-side, so this never persists a link the document
   * doesn't actually conform to even under a race with a concurrent release.
   */
  protected upgrade(): void {
    this.isUpgrading.set(true);
    this.upgradeError.set(null);
    this.resourceService.linkSchema(this.resourceId(), this.link().schema_id).subscribe({
      next: () => {
        this.isUpgrading.set(false);
        this.upgraded.emit();
      },
      error: (error: HttpErrorResponse) => {
        this.isUpgrading.set(false);
        this.upgradeError.set(
          error.status === 422
            ? 'This resource no longer conforms — cannot upgrade.'
            : 'Unable to upgrade this schema link.',
        );
      },
    });
  }
}
