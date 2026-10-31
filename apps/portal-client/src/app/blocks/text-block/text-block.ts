import { Component, input } from '@angular/core';
import type { BlockOf } from '../../core/content.model';
import { RichText } from '../../shared/rich-text/rich-text';

@Component({
  selector: 'pt-text-block',
  imports: [RichText],
  templateUrl: './text-block.html',
  styleUrl: './text-block.scss',
})
export class TextBlock {
  readonly block = input.required<BlockOf<'text'>>();
}
