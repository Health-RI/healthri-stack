import { HttpClient } from '@angular/common/http';
import { Service, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import type { AuthorizeResponse, JiraConnection } from './chat.model';
import { ConfigService } from './config.service';
import { PageNavigation } from './page-navigation';

/** The query parameter the server's sign-in redirect says how it went in. */
export const JIRA_OUTCOME_PARAM = 'jira';

/** How coming back from Atlassian went, as the server writes it into `?jira=`. */
export const JiraOutcome = {
  connected: 'connected',
  failed: 'failed',
  noSite: 'no_site',
} as const;
export type JiraOutcome = (typeof JiraOutcome)[keyof typeof JiraOutcome];

const OUTCOMES: readonly string[] = Object.values(JiraOutcome);

/** The outcome a query value names, or `null` for anything else: a URL is never trusted to say more. */
export function parseJiraOutcome(value: string | null | undefined): JiraOutcome | null {
  return value !== null && value !== undefined && OUTCOMES.includes(value)
    ? (value as JiraOutcome)
    : null;
}

/** The page's path without its query or fragment: where to come back to, minus an old outcome. */
export function pathOnly(url: string): string {
  return url.split(/[?#]/)[0];
}

/**
 * Whether the person is signed in to Atlassian, and signing in and out. Tickets are created with
 * the person's own Atlassian sign-in, so everything that creates one asks this first. The server
 * keeps the tokens; the browser only learns whether there is a connection and whose.
 */
@Service()
export class JiraConnectionService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);
  private readonly router = inject(Router);
  private readonly navigation = inject(PageNavigation);

  private readonly version = signal(0);

  readonly connection = rxResource({
    params: () => this.version(),
    stream: () => this.http.get<JiraConnection>(this.url('/api/jira/connection')),
  });

  /** True only once the server has said so; unknown and failed count as not signed in. */
  readonly connected = computed(
    () => this.connection.hasValue() && this.connection.value().connected,
  );

  private url(path: string): string {
    return `${this.config.apiBaseUrl}${path}`;
  }

  /** Asks the server again, e.g. after it turned out the sign-in had ended. */
  reload(): void {
    this.version.update((version) => version + 1);
  }

  /** Sends the browser to Atlassian, to come back to the page it is on now. */
  async connect(): Promise<void> {
    const { url } = await firstValueFrom(
      this.http.post<AuthorizeResponse>(this.url('/api/jira/connection/authorize'), {
        return_to: pathOnly(this.router.url),
      }),
    );
    this.navigation.go(url);
  }

  /** Makes the server forget the sign-in; creating a ticket then needs a new one. */
  async disconnect(): Promise<void> {
    await firstValueFrom(this.http.delete(this.url('/api/jira/connection')));
    this.reload();
  }
}
