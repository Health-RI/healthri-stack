import { DOCUMENT, Service, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';

/**
 * Puts a short note in front of the browser tab's title while the person is looking at another
 * tab, and takes it away when they come back: "New reply · PO Box". A reply can take up to a
 * minute, and this is how someone who switched away meanwhile sees, from the tab bar, that it came.
 *
 * Nothing changes while the page is visible: the person sees the news on the page itself.
 */
@Service()
export class TabTitleNotifier {
  private readonly document = inject(DOCUMENT);
  private readonly title = inject(Title);

  /** The title as it was before the note, while one is shown. */
  private original: string | null = null;

  /**
   * Shows `note` in the tab's title if the page is hidden, until it is visible again. A second
   * note before the person comes back replaces the first rather than stacking up.
   */
  notify(note: string): void {
    if (this.document.visibilityState !== 'hidden') {
      return;
    }
    if (this.original === null) {
      this.original = this.title.getTitle();
      this.document.addEventListener('visibilitychange', this.restoreWhenVisible);
    }
    this.title.setTitle(`${note} · ${this.original}`);
  }

  /** An arrow function, so the same function is added and removed as the listener. */
  private readonly restoreWhenVisible = (): void => {
    if (this.document.visibilityState === 'hidden' || this.original === null) {
      return;
    }
    this.title.setTitle(this.original);
    this.original = null;
    this.document.removeEventListener('visibilitychange', this.restoreWhenVisible);
  };
}
