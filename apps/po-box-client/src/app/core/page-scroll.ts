import { DOCUMENT, Service, inject } from '@angular/core';

/** The media query of a person who asked their system for less motion. */
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/**
 * How far, in CSS pixels, the page may move between sending and the reply arriving and still count
 * as "not scrolled": a few pixels of the layout settling (a banner closing) is not the person
 * reading something else.
 */
const SCROLL_TOLERANCE_PX = 48;

/**
 * Moves the page to something that just appeared, without pulling it away from what the person
 * chose to look at. The page itself scrolls (there is no inner chat box), so this works on the
 * window: `mark()` notes where the person was when they sent, and `movedSinceMark()` tells whether
 * they scrolled elsewhere while waiting, in which case the page offers to go to the reply instead
 * of going there by itself.
 */
@Service()
export class PageScroll {
  private readonly document = inject(DOCUMENT);
  private marked: number | null = null;

  private get window(): Window | null {
    return this.document.defaultView;
  }

  /** Notes where the page is now. */
  mark(): void {
    this.marked = this.window?.scrollY ?? 0;
  }

  /** Whether the person scrolled away from where `mark()` noted; true when nothing was marked. */
  movedSinceMark(): boolean {
    if (this.marked === null) {
      return true;
    }
    return Math.abs((this.window?.scrollY ?? 0) - this.marked) > SCROLL_TOLERANCE_PX;
  }

  /** Where an element is against the window: above it, below it, or (at least partly) in it. */
  whereIs(element: Element): 'above' | 'in-view' | 'below' {
    const box = element.getBoundingClientRect();
    if (box.bottom <= 0) {
      return 'above';
    }
    return box.top >= (this.window?.innerHeight ?? 0) ? 'below' : 'in-view';
  }

  /** Whether all of an element is inside the window, top and bottom. */
  isFullyInView(element: Element): boolean {
    const box = element.getBoundingClientRect();
    return box.top >= 0 && box.bottom <= (this.window?.innerHeight ?? 0);
  }

  /**
   * Scrolls so the element's top is at the top of the window, smoothly unless the person asked
   * for less motion. With `focus`, the keyboard lands there too (the element needs a tabindex).
   */
  reveal(element: HTMLElement, { focus = false } = {}): void {
    const reduceMotion = this.window?.matchMedia(REDUCED_MOTION_QUERY).matches ?? true;
    element.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' });
    if (focus) {
      element.focus({ preventScroll: true });
    }
  }

  /** `reveal` with focus, for an element found by id; does nothing when there is none. */
  revealById(id: string): void {
    const element = this.document.getElementById(id);
    if (element !== null) {
      this.reveal(element, { focus: true });
    }
  }
}
