import { Component, input } from '@angular/core';

export type StatusIconName = 'check' | 'alert-circle' | 'alert-triangle';

/**
 * The small line icons the save indicators put before their words. Decorative only: the words
 * beside them carry the meaning, so the icon is hidden from assistive technology. Sized to the
 * surrounding text and drawn in its color. Internal to `@health-ri/ui`, not exported.
 */
@Component({
  selector: 'ui-status-icon',
  templateUrl: './status-icon.html',
  styleUrl: './status-icon.scss',
})
export class StatusIcon {
  readonly name = input.required<StatusIconName>();
}
