import { Component, input } from '@angular/core';
import type { BlockOf } from '../../core/content.model';
import { Icon } from '../../shared/icon/icon';
import { Link } from '../../shared/link/link';

@Component({
  selector: 'pt-reference-list-block',
  imports: [Link, Icon],
  templateUrl: './reference-list-block.html',
  styleUrl: './reference-list-block.scss',
})
export class ReferenceListBlock {
  readonly block = input.required<BlockOf<'reference_list'>>();
}
