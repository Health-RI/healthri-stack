import { Component, input, output } from '@angular/core';
import { Button } from '@health-ri/ui';
import type { Overview } from '../../core/drafts-overview.service';

/**
 * The compact list at the top of the drafts: every draft with its type, title and whether it is
 * ready, not ready (and why) or already in Jira, so the person sees at a glance where a batch
 * stands and can jump to the one draft they want instead of scrolling through all of them.
 */
@Component({
  selector: 'pob-drafts-overview',
  imports: [Button],
  templateUrl: './drafts-overview.html',
  styleUrl: './drafts-overview.scss',
})
export class DraftsOverview {
  readonly overview = input.required<Overview>();

  /** The person wants to go to this draft's card. */
  readonly jump = output<string>();

  /** The person wants readiness checked again after a check failed. */
  readonly retry = output();
}
