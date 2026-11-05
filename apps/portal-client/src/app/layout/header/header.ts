import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import Keycloak from 'keycloak-js';
import { AssetUrlPipe } from '../../core/asset-url.pipe';
import type { Alternate, Site } from '../../core/content.model';
import { LanguageSwitchService } from '../../core/language-switch.service';
import { Dropdown } from '../../shared/dropdown/dropdown';
import { Icon } from '../../shared/icon/icon';
import { Link } from '../../shared/link/link';

/** The Keycloak token claim holding the name to show for a signed-in visitor. */
const USERNAME_CLAIM = 'preferred_username';

@Component({
  selector: 'pt-header',
  imports: [RouterLink, AssetUrlPipe, Dropdown, Icon, Link],
  templateUrl: './header.html',
  styleUrl: './header.scss',
})
export class Header {
  private readonly keycloak = inject(Keycloak);
  private readonly languageSwitch = inject(LanguageSwitchService);

  readonly site = input.required<Site>();
  /** The current page's counterparts in the other languages. */
  readonly alternates = input.required<readonly Alternate[]>();

  protected readonly menuOpen = signal(false);
  protected readonly languageTargets = computed(() =>
    this.languageSwitch.targets(
      this.site().languages,
      this.alternates(),
      this.site().language_current.code,
    ),
  );
  protected readonly authenticated = this.keycloak.authenticated === true;
  protected readonly username = computed(() => {
    // eslint-disable-next-line security/detect-object-injection -- USERNAME_CLAIM is a constant.
    const claim: unknown = this.keycloak.tokenParsed?.[USERNAME_CLAIM];
    return typeof claim === 'string' ? claim : '';
  });

  protected toggleAuthentication(): void {
    if (this.authenticated) {
      void this.keycloak.logout({ redirectUri: window.location.origin });
    } else {
      void this.keycloak.login({ redirectUri: window.location.href });
    }
  }
}
