import { Component, input } from '@angular/core';
import type { Block as BlockModel } from '../../core/content.model';
import { CardsBlock } from '../cards-block/cards-block';
import { ExpanderBlock } from '../expander-block/expander-block';
import { FeaturesBlock } from '../features-block/features-block';
import { HighlightBlock } from '../highlight-block/highlight-block';
import { QuoteBlock } from '../quote-block/quote-block';
import { ReferenceListBlock } from '../reference-list-block/reference-list-block';
import { TextBlock } from '../text-block/text-block';
import { TwoColumnsBlock } from '../two-columns-block/two-columns-block';
import { VideoBlock } from '../video-block/video-block';

/** Renders one block of a page's body with the component for its type. */
@Component({
  selector: 'pt-block',
  imports: [
    TextBlock,
    HighlightBlock,
    ExpanderBlock,
    QuoteBlock,
    VideoBlock,
    ReferenceListBlock,
    CardsBlock,
    FeaturesBlock,
    TwoColumnsBlock,
  ],
  templateUrl: './block.html',
})
export class Block {
  readonly block = input.required<BlockModel>();
}
