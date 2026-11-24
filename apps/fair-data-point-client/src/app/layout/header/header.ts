import { Component, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { Button } from '@health-ri/ui';
import Keycloak from 'keycloak-js';
import { of } from 'rxjs';
import { isAdmin } from '../../admin/admin-permissions';
import { MeService } from '../../core/me.service';

@Component({
  selector: 'fdp-header',
  imports: [RouterLink, RouterLinkActive, Button],
  templateUrl: './header.html',
  styleUrl: './header.scss',
})
export class Header {
  protected readonly keycloak = inject(Keycloak);

  private readonly meService = inject(MeService);

  // `provideKeycloak`'s `onLoad: 'check-sso'` (see app.config.ts) has already resolved by the
  // time this field initializer runs, so `keycloak.authenticated` is reliable here. A logout
  // triggers a full-page redirect, so there's no need to reset this resource by hand afterwards.
  protected readonly me = rxResource({
    stream: () => (this.keycloak.authenticated ? this.meService.get() : of(null)),
  });

  /** Whether to offer the admin pages; the server checks again on every request. */
  protected readonly isAdmin = computed(() => !this.me.error() && isAdmin(this.me.value()));

  protected login(): void {
    this.keycloak.login();
  }

  protected logout(): void {
    this.keycloak.logout({ redirectUri: window.location.origin });
  }
}
