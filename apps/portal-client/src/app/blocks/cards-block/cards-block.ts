import { Component, input } from '@angular/core';
import type { BlockOf } from '../../core/content.model';
import { AssetUrlPipe } from '../../core/asset-url.pipe';
import { Icon } from '../../shared/icon/icon';
import { Link } from '../../shared/link/link';
import { RichText } from '../../shared/rich-text/rich-text';

/** A grid of cards: on the landing page the big navy ones with a picture, elsewhere text-only. */
@Component({
  selector: 'pt-cards-block',
  imports: [AssetUrlPipe, Icon, Link, RichText],
  templateUrl: './cards-block.html',
  styleUrl: './cards-block.scss',
})
export class CardsBlock {
  readonly block = input.required<BlockOf<'cards'>>();
}
