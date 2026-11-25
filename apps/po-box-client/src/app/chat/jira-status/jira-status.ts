import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { Banner, Button, type BannerVariant } from '@health-ri/ui';
import {
  JIRA_OUTCOME_PARAM,
  JiraConnectionService,
  JiraOutcome,
  parseJiraOutcome,
} from '../../core/jira-connection.service';
import { SessionService } from '../../core/session.service';

interface OutcomeMessage {
  variant: BannerVariant;
  text: string;
}

const OUTCOME_MESSAGES = new Map<JiraOutcome, OutcomeMessage>([
  [JiraOutcome.connected, { variant: 'success', text: 'You are signed in with Atlassian.' }],
  [
    JiraOutcome.failed,
    { variant: 'danger', text: 'Signing in did not work, or was not approved. Try again.' },
  ],
  [
    JiraOutcome.noSite,
    {
      variant: 'danger',
      text: 'Your Atlassian account cannot reach the Jira site PO Box creates tickets in. Ask a Jira administrator for access, then try again.',
    },
  ],
]);

/**
 * Shows how coming back from Atlassian went, and says so when the person's Atlassian sign-in has
 * ended while their PO Box session carries on (tickets are created as them, so they sign in again).
 */
@Component({
  selector: 'pob-jira-status',
  imports: [Banner, Button],
  templateUrl: './jira-status.html',
  styleUrl: './jira-status.scss',
})
export class JiraStatus {
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);

  protected readonly jira = inject(JiraConnectionService);

  /** The `?jira=` value the sign-in redirect came back with, when it did. */
  readonly outcome = input<string | undefined>();

  protected readonly shown = signal<OutcomeMessage | null>(null);

  constructor() {
    // The outcome is shown once and taken out of the address, so a reload does not repeat it.
    effect(() => {
      const outcome = parseJiraOutcome(this.outcome());
      if (outcome === null) {
        return;
      }
      untracked(() => {
        this.shown.set(OUTCOME_MESSAGES.get(outcome) ?? null);
        void this.router.navigate([], {
          queryParams: { [JIRA_OUTCOME_PARAM]: null },
          queryParamsHandling: 'merge',
          replaceUrl: true,
        });
      });
    });
  }

  protected signIn(): void {
    this.session.login();
  }
}
