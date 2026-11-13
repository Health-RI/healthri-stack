import { Component, inject } from '@angular/core';
import { Banner } from '@health-ri/ui';
import { FlashMessageService } from './flash-message.service';

/**
 * Shows the message the previous page left with `FlashMessageService`, if there is one. Put it
 * where the message should appear; it shows once and is gone on the next visit.
 */
@Component({
  selector: 'fdp-flash-message',
  imports: [Banner],
  templateUrl: './flash-message.html',
})
export class FlashMessage {
  protected readonly message = inject(FlashMessageService).take();
}
