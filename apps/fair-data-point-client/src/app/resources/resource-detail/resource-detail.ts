import { DatePipe } from '@angular/common';
import type { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Button, TextField } from '@health-ri/ui';
import { MeService } from '../../core/me.service';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { ResourceSchemaLink } from '../resource-schema-link/resource-schema-link';
import { ResourceService } from '../resource.service';

// This client's own name for the privileged role — see AGENTS.md's "Authorization is generic
// RBAC" note: a role name is UI policy specific to this one check, defined next to it rather
// than centralized. Only gates whether the Edit link is *shown*; the server enforces the same
// rule for real via resources::authorize_edit regardless of what the client displays.
const ROLE_ADMIN = 'admin';

@Component({
  selector: 'fdp-resource-detail',
  imports: [RouterLink, DatePipe, ErrorBanner, ResourceSchemaLink, Button, TextField],
  templateUrl: './resource-detail.html',
  styleUrl: './resource-detail.scss',
})
export class ResourceDetail {
  // `schemaId` bound from the `:schemaId` route param when reached via a schema-scoped route,
  // only used for the "back to resources" link (a resource is addressed by its own id, not
  // scoped by which schema it belongs to — it may belong to several, or none).
  readonly schemaId = input<string>();
  readonly id = input.required<string>();

  private readonly resourceService = inject(ResourceService);
  private readonly meService = inject(MeService);

  protected readonly resource = rxResource({
    params: () => ({ id: this.id() }),
    stream: ({ params }) => this.resourceService.get(params.id),
  });

  protected readonly rdfDocument = rxResource({
    params: () => ({ id: this.id() }),
    stream: ({ params }) => this.resourceService.getRdfDocument(params.id),
  });

  private readonly me = rxResource({ stream: () => this.meService.get() });

  /** UX only, not a security boundary — see the `ROLE_ADMIN` comment above. */
  protected readonly canEdit = computed(() => {
    const currentUser = this.me.value();
    const currentResource = this.resource.value();
    if (!currentUser || !currentResource) {
      return false;
    }
    return (
      currentUser.sub === currentResource.owner_subject || currentUser.roles.includes(ROLE_ADMIN)
    );
  });

  protected readonly linkSchemaId = signal('');
  protected readonly linkError = signal<string | null>(null);
  protected readonly isLinking = signal(false);

  protected onLinkSchemaIdInput(event: Event): void {
    this.linkSchemaId.set((event.target as HTMLInputElement).value);
    this.linkError.set(null);
  }

  /** Attempts to link this resource to the schema id currently typed into the link form. */
  protected linkSchema(): void {
    const schemaId = this.linkSchemaId().trim();
    if (!schemaId) {
      return;
    }
    this.isLinking.set(true);
    this.linkError.set(null);
    this.resourceService.linkSchema(this.id(), schemaId).subscribe({
      next: () => {
        this.isLinking.set(false);
        this.linkSchemaId.set('');
        this.resource.reload();
      },
      error: (error: HttpErrorResponse) => {
        this.isLinking.set(false);
        this.linkError.set(
          error.status === 422
            ? 'This resource does not conform to that schema.'
            : 'Unable to link that schema — check the id is correct.',
        );
      },
    });
  }

  protected unlinkSchema(schemaId: string): void {
    this.resourceService.unlinkSchema(this.id(), schemaId).subscribe(() => this.resource.reload());
  }
}

