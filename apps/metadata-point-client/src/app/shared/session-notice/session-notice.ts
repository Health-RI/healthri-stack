import { Component, inject } from '@angular/core';
import { Banner, Button } from '@health-ri/ui';
import { SessionService } from '../../core/session.service';

/** Says so when the sign-in has ended, with a button to sign in again. Shown above every page. */
@Component({
  selector: 'mdp-session-notice',
  imports: [Banner, Button],
  templateUrl: './session-notice.html',
})
export class SessionNotice {
  protected readonly session = inject(SessionService);
}
