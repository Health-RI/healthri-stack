import { Service, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';

/** What every tab is called after, so a tab in a crowd says which application it belongs to. */
export const APP_TITLE = 'FAIR Data Point';

/** Separates the page from the application in a tab title. */
const SEPARATOR = ' · ';

/**
 * The title of the browser tab: the page's own name, then the application's. A route names its
 * page (`title` in the route table, applied by [`PageTitleStrategy`]); a page that is about one
 * thing, such as a record, names itself once it has loaded.
 */
@Service()
export class PageTitleService {
  private readonly title = inject(Title);

  /** The full tab title for a page called `page`; just the application's for none. */
  format(page: string | undefined): string {
    const name = page?.trim();
    return name === undefined || name === '' ? APP_TITLE : `${name}${SEPARATOR}${APP_TITLE}`;
  }

  /** Names the current page. */
  set(page: string | undefined): void {
    this.title.setTitle(this.format(page));
  }
}
