import { HttpClient } from '@angular/common/http';
import { Service, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import type { JiraConnection } from './chat.model';
import { ConfigService } from './config.service';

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

/**
 * Whether the person's Atlassian sign-in is still good. Tickets are created with it, so everything
 * that creates one asks this first. A PO Box session can outlast it (an Atlassian token that
 * cannot be renewed runs out after an hour), and then signing in again is what brings it back. The
 * server keeps the tokens; the browser only learns whether there is a connection and whose.
 */
@Service()
export class JiraConnectionService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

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
}
