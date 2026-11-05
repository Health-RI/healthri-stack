import { Component, forwardRef, input } from '@angular/core';
import type { BlockOf } from '../../core/content.model';
import { Block } from '../block/block';

/** Two columns of blocks side by side (stacked on a narrow screen). A column holds blocks, which
 * may themselves be any block type, so this component and {@link Block} refer to each other. */
@Component({
  selector: 'pt-two-columns-block',
  // `forwardRef`: `Block` imports this component and this imports `Block`, so one of them is not
  // yet defined when the other's decorator runs (NG0919).
  imports: [forwardRef(() => Block)],
  templateUrl: './two-columns-block.html',
  styleUrl: './two-columns-block.scss',
})
export class TwoColumnsBlock {
  readonly block = input.required<BlockOf<'two_columns'>>();
}
