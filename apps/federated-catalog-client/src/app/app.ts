import { Component, inject, signal } from '@angular/core';
import { JsonPipe } from '@angular/common';
import { RouterOutlet } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { Button } from '@health-ri/ui';
import Keycloak from 'keycloak-js';
import { environment } from '../environments/environment';
import type { Me } from './core/me.model';

@Component({
  standalone: true,
  imports: [RouterOutlet, JsonPipe, Button],
  selector: 'fc-root',
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected readonly title = 'federated-catalog-client';
  protected readonly keycloak = inject(Keycloak);
  protected readonly me = signal<Me | null>(null);

  private readonly http = inject(HttpClient);

  protected login(): void {
    this.keycloak.login();
  }

  protected logout(): void {
    this.keycloak.logout({ redirectUri: window.location.origin });
  }

  protected callMe(): void {
    this.http
      .get<Me>(`${environment.apiBaseUrl}/api/me`)
      .subscribe((response) => this.me.set(response));
  }
}
