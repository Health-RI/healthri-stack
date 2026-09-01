import { Component, inject, signal } from '@angular/core';
import { JsonPipe } from '@angular/common';
import { RouterOutlet } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import Keycloak from 'keycloak-js';
import { environment } from '../environments/environment';

@Component({
  standalone: true,
  imports: [RouterOutlet, JsonPipe],
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected readonly title = 'fair-data-point-client';
  protected readonly keycloak = inject(Keycloak);
  protected readonly me = signal<unknown>(null);

  private readonly http = inject(HttpClient);

  protected login(): void {
    this.keycloak.login();
  }

  protected logout(): void {
    this.keycloak.logout({ redirectUri: window.location.origin });
  }

  protected callMe(): void {
    this.http
      .get(`${environment.apiBaseUrl}/api/me`)
      .subscribe((response) => this.me.set(response));
  }
}
