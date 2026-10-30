import { TestBed } from '@angular/core/testing';
import type { Block } from './content.model';
import { AnchorMenuService } from './anchor-menu.service';

describe('AnchorMenuService', () => {
  const menu = TestBed.inject(AnchorMenuService);

  it('lists the h2 headings of text blocks, with the fragment RichText gives them', () => {
    const body: Block[] = [
      { type: 'text', html: '<h2>Over</h2><p>x</p>' },
      { type: 'quote', title: 'q', text: 't' },
      { type: 'text', html: '<h2 class="c">Aan <em>de</em> slag</h2>' },
    ];
    expect(menu.items(body)).toEqual([
      { label: 'Over', fragment: 'over' },
      { label: 'Aan de slag', fragment: 'aan-de-slag' },
    ]);
  });

  it('is empty without headings', () => {
    expect(menu.items([{ type: 'text', html: '<p>no heading</p>' }])).toEqual([]);
  });
});
