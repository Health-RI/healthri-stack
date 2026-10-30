import { Component, input } from '@angular/core';
import type { BlockOf } from '../../core/content.model';
import { Block } from '../block/block';

/** Two columns of blocks side by side (stacked on a narrow screen). A column holds blocks, which
 * may themselves be any block type, so this component and {@link Block} refer to each other. */
@Component({
  selector: 'pt-two-columns-block',
  imports: [Block],
  templateUrl: './two-columns-block.html',
  styleUrl: './two-columns-block.scss',
})
export class TwoColumnsBlock {
  readonly block = input.required<BlockOf<'two_columns'>>();
}
