import { Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { Banner, Button, TextField } from '@health-ri/ui';
import Keycloak from 'keycloak-js';
import { MeService } from '../core/me.service';
import { FlashMessage } from '../shared/flash-message/flash-message';
import { mayChangeSchemas } from '../schemas/schema-permissions';
import { HomeService } from './home.service';

/**
 * The front page, readable without signing in: what this FAIR Data Point is, a way into the
 * catalogue (a search, or a type), what to do when you describe data rather than look for it,
 * and where a developer can read it by machine. Presentational: the content and the addresses
 * come from `HomeService`.
 */
@Component({
  selector: 'fdp-home',
  imports: [Banner, Button, FlashMessage, RouterLink, TextField],
  templateUrl: './home.html',
  styleUrl: './home.scss',
})
export class Home {
  protected readonly service = inject(HomeService);
  protected readonly keycloak = inject(Keycloak);

  private readonly router = inject(Router);
  private readonly meService = inject(MeService);

  protected readonly about = rxResource({ stream: () => this.service.about() });
  protected readonly summary = rxResource({ stream: () => this.service.summary() });
  // `null` for a visitor who is not signed in; `MeService` does not ask the server then.
  private readonly me = rxResource({ stream: () => this.meService.get() });

  protected readonly typeLinks = computed(() => {
    const summary = this.summary.hasValue() ? this.summary.value() : undefined;
    return summary === undefined ? [] : this.service.typeLinks(summary);
  });
  protected readonly canChangeSchemas = computed(() =>
    mayChangeSchemas(this.me.value() ?? undefined),
  );
  protected readonly developer = this.service.developerLinks();
  protected readonly text = signal('');

  protected onTextInput(event: Event): void {
    this.text.set((event.target as HTMLInputElement).value);
  }

  protected search(event: Event): void {
    event.preventDefault();
    void this.router.navigate(['/resources'], {
      queryParams: this.service.searchQueryParams(this.text()),
    });
  }

  protected login(): void {
    void this.keycloak.login();
  }
}
