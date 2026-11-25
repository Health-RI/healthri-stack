import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Button } from '@health-ri/ui';
import { SessionService } from '../../core/session.service';

@Component({
  selector: 'pob-header',
  imports: [RouterLink, Button],
  templateUrl: './header.html',
  styleUrl: './header.scss',
})
export class Header {
  protected readonly session = inject(SessionService);

  protected login(): void {
    this.session.login();
  }

  protected async logout(): Promise<void> {
    await this.session.logout();
  }
}
