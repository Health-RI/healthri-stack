import { Component, input } from '@angular/core';
import type { OptionalLink } from '../../core/content.model';
import { Breadcrumbs } from '../../layout/breadcrumbs/breadcrumbs';
import { RichText } from '../rich-text/rich-text';

/** A content page's title, breadcrumb trail and lead paragraph. */
@Component({
  selector: 'pt-page-head',
  imports: [Breadcrumbs, RichText],
  templateUrl: './page-head.html',
  styleUrl: './page-head.scss',
})
export class PageHead {
  readonly title = input.required<string>();
  readonly trail = input.required<readonly OptionalLink[]>();
  readonly breadcrumbLabel = input.required<string>();
  readonly introductionHtml = input<string | null>(null);
}
