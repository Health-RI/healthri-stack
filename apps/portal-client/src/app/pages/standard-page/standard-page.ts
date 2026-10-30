import { Component, input } from '@angular/core';
import { Block } from '../../blocks/block/block';
import type { Page, Site } from '../../core/content.model';
import { PageHead } from '../../shared/page-head/page-head';

/** A plain content page: a narrow centred column with its blocks under the title. */
@Component({
  selector: 'pt-standard-page',
  imports: [PageHead, Block],
  templateUrl: './standard-page.html',
  styleUrl: './standard-page.scss',
})
export class StandardPage {
  readonly page = input.required<Page>();
  readonly site = input.required<Site>();
}
