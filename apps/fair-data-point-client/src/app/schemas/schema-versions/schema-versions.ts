import type { HttpErrorResponse } from '@angular/common/http';
import { DatePipe } from '@angular/common';
import { Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Banner, Button, TextField } from '@health-ri/ui';
import { of } from 'rxjs';
import { isApiErrorBody } from '../../core/api-error.model';
import { GraphDiffView } from '../../shared/graph-diff-view/graph-diff-view';
import { TargetClassPills } from '../../shared/target-class-pills/target-class-pills';
import type { ReleaseRequest } from '../schema-version.model';
import { SchemaService } from '../schema.service';

@Component({
  selector: 'fdp-schema-versions',
  imports: [RouterLink, DatePipe, Banner, TargetClassPills, GraphDiffView, Button, TextField],
  templateUrl: './schema-versions.html',
  styleUrl: './schema-versions.scss',
})
export class SchemaVersions {
  // Bound from the `:schemaId` route param via `withComponentInputBinding()`.
  readonly schemaId = input.required<string>();

  private readonly schemaService = inject(SchemaService);

  protected readonly versions = rxResource({
    params: () => ({ schemaId: this.schemaId() }),
    stream: ({ params }) => this.schemaService.listVersions(params.schemaId),
  });

  // The API returns versions oldest-first (release order, which `release()` itself relies on to
  // validate strictly-increasing semver) - reversed here purely for display, so the most
  // recently released version is the first row instead of the last.
  protected readonly versionsDescending = computed(() =>
    [...(this.versions.value() ?? [])].reverse(),
  );

  protected readonly existingDraft = rxResource({
    params: () => ({ schemaId: this.schemaId() }),
    stream: ({ params }) => this.schemaService.getDraft(params.schemaId),
  });

  // Only fetched once `existingDraft` has settled to an actual open draft — the endpoint itself
  // 404s without one, and there'd be nothing to release anyway. This also defers the fetch while
  // `existingDraft` is still loading (`value()` is `undefined`) rather than firing (and likely
  // 404ing) before the draft's own presence is even known.
  protected readonly compatibility = rxResource({
    params: () => {
      const draft = this.existingDraft.value();
      return draft === undefined || draft === null ? null : { schemaId: this.schemaId() };
    },
    stream: ({ params }) =>
      params === null ? of(null) : this.schemaService.getCompatibility(params.schemaId),
  });

  protected readonly newVersion = signal('');
  protected readonly isReleasing = signal(false);
  protected readonly releaseError = signal<string | null>(null);

  protected readonly releasedMessage = signal<string | null>(null);

  protected onNewVersionInput(event: Event): void {
    this.newVersion.set((event.target as HTMLInputElement).value);
  }

  protected release(): void {
    this.releaseError.set(null);
    this.releasedMessage.set(null);

    const version = this.newVersion().trim();
    if (version.length === 0) {
      this.releaseError.set('Enter a version number before releasing.');
      return;
    }

    const request: ReleaseRequest = { version };
    this.isReleasing.set(true);
    this.schemaService.releaseVersion(this.schemaId(), request).subscribe({
      next: () => {
        this.isReleasing.set(false);
        this.releasedMessage.set(`Version ${version} is released.`);
        this.newVersion.set('');
        this.versions.reload();
        this.existingDraft.reload();
      },
      error: (error: HttpErrorResponse) => {
        this.isReleasing.set(false);
        // Same plain `AppError` shape as schema/draft creation — a bad semver string, or a
        // version not greater than the current latest.
        this.releaseError.set(
          isApiErrorBody(error.error) ? error.error.error : 'Unable to release this version.',
        );
      },
    });
  }
}
