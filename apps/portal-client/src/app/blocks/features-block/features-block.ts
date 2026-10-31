import { Component, input } from '@angular/core';
import type { BlockOf } from '../../core/content.model';
import { AssetUrlPipe } from '../../core/asset-url.pipe';
import { Icon } from '../../shared/icon/icon';
import { Link } from '../../shared/link/link';
import { RichText } from '../../shared/rich-text/rich-text';

/** Icon-topped teasers on a tinted full-width band. */
@Component({
  selector: 'pt-features-block',
  imports: [AssetUrlPipe, Icon, Link, RichText],
  templateUrl: './features-block.html',
  styleUrl: './features-block.scss',
})
export class FeaturesBlock {
  readonly block = input.required<BlockOf<'features'>>();
}
