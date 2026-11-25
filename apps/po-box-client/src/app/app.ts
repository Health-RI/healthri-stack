import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Banner, Button } from '@health-ri/ui';
import { SessionService } from './core/session.service';
import { Header } from './layout/header/header';

@Component({
  imports: [Banner, Button, RouterOutlet, Header],
  selector: 'pob-root',
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected readonly session = inject(SessionService);

  protected login(): void {
    this.session.login();
  }
}
