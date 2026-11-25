import { Service } from '@angular/core';

/**
 * Leaves this app for another address (an Atlassian consent screen), which the router cannot do.
 * A service of its own so the one `window.location` call sits behind a seam a spec can replace.
 */
@Service()
export class PageNavigation {
  go(url: string): void {
    window.location.assign(url);
  }
}
