import { Component, input } from '@angular/core';
import type { BlockOf } from '../../core/content.model';
import { Icon } from '../../shared/icon/icon';
import { RichText } from '../../shared/rich-text/rich-text';

/** An accordion. Uses native `<details>`, which brings open/close, keyboard use and the
 * expanded state for assistive technology with no script. */
@Component({
  selector: 'pt-expander-block',
  imports: [RichText, Icon],
  templateUrl: './expander-block.html',
  styleUrl: './expander-block.scss',
})
export class ExpanderBlock {
  readonly block = input.required<BlockOf<'expander'>>();
}
