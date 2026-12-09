import type { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, input, output, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Banner, Button, TextField } from '@health-ri/ui';
import { isApiErrorBody } from '../../core/api-error.model';
import { GraphDiffView } from '../../shared/graph-diff-view/graph-diff-view';
import type { ReleaseRequest } from '../schema-version.model';
import { SchemaService } from '../schema.service';

/**
 * Releasing a schema's open draft as a new, immutable version: what the release would do to the
 * records on earlier versions, the version number, and a confirmation before anything is published
 * (a release cannot be undone, and everyone who reads the schema sees it at once).
 *
 * Only shown to someone who may change schemas, next to the draft it releases.
 */
@Component({
  selector: 'mdp-schema-release',
  imports: [RouterLink, Banner, Button, GraphDiffView, TextField],
  templateUrl: './schema-release.html',
  styleUrl: './schema-release.scss',
})
export class SchemaRelease {
  readonly schemaId = input.required<string>();

  /**
   * Why the draft cannot be released right now (it has edits that are not saved, so releasing
   * would publish something other than what is on screen), or `null` when it can.
   */
  readonly blockedReason = input<string | null>(null);

  /** Emits the version number once it has been released. */
  readonly released = output<string>();

  private readonly schemaService = inject(SchemaService);

  protected readonly compatibility = rxResource({
    params: () => ({ schemaId: this.schemaId() }),
    stream: ({ params }) => this.schemaService.getCompatibility(params.schemaId),
  });

  protected readonly newVersion = signal('');
  protected readonly isConfirming = signal(false);
  protected readonly isReleasing = signal(false);
  protected readonly releaseError = signal<string | null>(null);

  /** How many records would stop conforming, for the confirmation to say plainly. */
  protected readonly regressionCount = computed(
    () => this.compatibility.value()?.regressions.length ?? 0,
  );

  protected onNewVersionInput(event: Event): void {
    this.newVersion.set((event.target as HTMLInputElement).value);
    // A confirmation names a version: a different one needs asking again.
    this.isConfirming.set(false);
  }

  /** First step: check there is a version number, then ask for confirmation. */
  protected requestRelease(): void {
    this.releaseError.set(null);
    if (this.newVersion().trim().length === 0) {
      this.releaseError.set('Enter a version number before releasing.');
      return;
    }
    this.isConfirming.set(true);
  }

  protected cancelRelease(): void {
    this.isConfirming.set(false);
  }

  protected confirmRelease(): void {
    this.releaseError.set(null);
    const version = this.newVersion().trim();
    const request: ReleaseRequest = { version };
    this.isReleasing.set(true);
    this.schemaService.releaseVersion(this.schemaId(), request).subscribe({
      next: () => {
        this.isReleasing.set(false);
        this.isConfirming.set(false);
        this.released.emit(version);
      },
      error: (error: HttpErrorResponse) => {
        this.isReleasing.set(false);
        this.isConfirming.set(false);
        // Same plain `AppError` shape as schema/draft creation — a bad semver string, or a
        // version not greater than the current latest.
        this.releaseError.set(
          isApiErrorBody(error.error) ? error.error.error : 'Unable to release this version.',
        );
      },
    });
  }
}
