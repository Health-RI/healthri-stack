import { Service } from '@angular/core';
import type { Block } from './content.model';
import { slugify } from './slugify';

export interface AnchorItem {
  readonly label: string;
  /** The id `RichText` gives the matching heading. */
  readonly fragment: string;
}

/** The "on this page" menu of a long page: one entry per heading in its text blocks. */
@Service()
export class AnchorMenuService {
  items(body: readonly Block[]): AnchorItem[] {
    return body
      .filter((block) => block.type === 'text')
      .flatMap((block) => [...block.html.matchAll(/<h2[^>]*>(.*?)<\/h2>/gs)])
      .map(([, inner]) =>
        inner
          .replace(/<[^>]+>/g, '')
          .replace(/\s+/g, ' ')
          .trim(),
      )
      .filter((label) => label !== '')
      .map((label) => ({ label, fragment: slugify(label) }));
  }
}
