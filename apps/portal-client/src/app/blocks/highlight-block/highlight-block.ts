import { Component, input } from '@angular/core';
import type { BlockOf } from '../../core/content.model';
import { AssetUrlPipe } from '../../core/asset-url.pipe';
import { RichText } from '../../shared/rich-text/rich-text';

@Component({
  selector: 'pt-highlight-block',
  imports: [RichText, AssetUrlPipe],
  templateUrl: './highlight-block.html',
  styleUrl: './highlight-block.scss',
})
export class HighlightBlock {
  readonly block = input.required<BlockOf<'highlight'>>();
}
