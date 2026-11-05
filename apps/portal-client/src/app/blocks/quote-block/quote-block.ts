import { Component, input } from '@angular/core';
import type { BlockOf } from '../../core/content.model';
import { AssetUrlPipe } from '../../core/asset-url.pipe';

@Component({
  selector: 'pt-quote-block',
  imports: [AssetUrlPipe],
  templateUrl: './quote-block.html',
  styleUrl: './quote-block.scss',
})
export class QuoteBlock {
  readonly block = input.required<BlockOf<'quote'>>();
}
