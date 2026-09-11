import { DatePipe } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { MeService } from '../../core/me.service';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { ResourceService } from '../resource.service';

// This client's own name for the privileged role — see AGENTS.md's "Authorization is generic
// RBAC" note: a role name is UI policy specific to this one check, defined next to it rather
// than centralized. Only gates whether the Edit link is *shown*; the server enforces the same
// rule for real via resources::authorize_edit regardless of what the client displays.
const ROLE_ADMIN = 'admin';

@Component({
  selector: 'fdp-resource-detail',
  imports: [RouterLink, DatePipe, ErrorBanner],
  templateUrl: './resource-detail.html',
  styleUrl: './resource-detail.scss',
})
export class ResourceDetail {
  // Both bound from route params via `withComponentInputBinding()` — `schemaId` only for the
  // "back to resources" link, `id` to actually fetch the resource (resources are addressed
  // directly by their own id, independent of which schema they belong to).
  readonly schemaId = input.required<string>();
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
}
