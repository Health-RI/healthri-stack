import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { Banner, Button, type BannerVariant } from '@health-ri/ui';
import { errorMessage } from '../../core/api-error';
import {
  JIRA_OUTCOME_PARAM,
  JiraConnectionService,
  JiraOutcome,
  parseJiraOutcome,
} from '../../core/jira-connection.service';

interface OutcomeMessage {
  variant: BannerVariant;
  text: string;
}

const OUTCOME_MESSAGES = new Map<JiraOutcome, OutcomeMessage>([
  [JiraOutcome.connected, { variant: 'success', text: 'You are signed in to Jira.' }],
  [
    JiraOutcome.failed,
    { variant: 'danger', text: 'Signing in to Jira did not work, or was not approved. Try again.' },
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
 * Says whether the person is signed in to Jira (the tickets are created as them, so they must
 * be), lets them sign in or out, and shows how coming back from Atlassian went.
 */
@Component({
  selector: 'pob-jira-status',
  imports: [Banner, Button],
  templateUrl: './jira-status.html',
  styleUrl: './jira-status.scss',
})
export class JiraStatus {
  private readonly jira = inject(JiraConnectionService);
  private readonly router = inject(Router);

  /** The `?jira=` value the sign-in redirect came back with, when it did. */
  readonly outcome = input<string | undefined>();

  protected readonly connection = this.jira.connection;
  protected readonly shown = signal<OutcomeMessage | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly working = signal(false);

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

  protected async signIn(): Promise<void> {
    await this.run(() => this.jira.connect());
  }

  protected async signOut(): Promise<void> {
    this.shown.set(null);
    await this.run(() => this.jira.disconnect());
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.working.set(true);
    this.error.set(null);
    try {
      await action();
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.working.set(false);
    }
  }
}
