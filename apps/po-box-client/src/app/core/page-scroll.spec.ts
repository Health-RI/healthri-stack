import { TestBed } from '@angular/core/testing';
import { PageScroll } from './page-scroll';

describe('PageScroll', () => {
  let scroll: PageScroll;
  let reduceMotion: boolean;

  function scrollTo(y: number): void {
    Object.defineProperty(window, 'scrollY', { value: y, configurable: true });
  }

  function element(top: number, bottom: number): HTMLElement {
    const el = document.createElement('div');
    el.getBoundingClientRect = () => ({ top, bottom }) as DOMRect;
    // jsdom lays nothing out, so it has no scrollIntoView of its own.
    el.scrollIntoView = jest.fn();
    return el;
  }

  beforeEach(() => {
    reduceMotion = false;
    window.matchMedia = jest.fn(() => ({ matches: reduceMotion }) as MediaQueryList);
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
    scrollTo(0);
    scroll = TestBed.inject(PageScroll);
  });

  it('counts as moved when nothing was marked', () => {
    expect(scroll.movedSinceMark()).toBe(true);
  });

  it('tells a page that stayed put, or nearly, from one the person scrolled', () => {
    scrollTo(1000);
    scroll.mark();
    scrollTo(1020);
    expect(scroll.movedSinceMark()).toBe(false);
    scrollTo(400);
    expect(scroll.movedSinceMark()).toBe(true);
  });

  it('says whether an element is above, in or below the window', () => {
    expect(scroll.whereIs(element(-300, -10))).toBe('above');
    expect(scroll.whereIs(element(-10, 40))).toBe('in-view');
    expect(scroll.whereIs(element(700, 900))).toBe('in-view');
    expect(scroll.whereIs(element(820, 900))).toBe('below');
  });

  it('says whether all of an element is in the window', () => {
    expect(scroll.isFullyInView(element(10, 700))).toBe(true);
    expect(scroll.isFullyInView(element(-10, 700))).toBe(false);
    expect(scroll.isFullyInView(element(10, 900))).toBe(false);
  });

  it('scrolls smoothly, or at once for someone who asked for less motion', () => {
    const el = element(900, 1000);
    scroll.reveal(el);
    expect(el.scrollIntoView).toHaveBeenLastCalledWith({ block: 'start', behavior: 'smooth' });
    reduceMotion = true;
    scroll.reveal(el);
    expect(el.scrollIntoView).toHaveBeenLastCalledWith({ block: 'start', behavior: 'auto' });
  });

  it('moves focus to an element found by id, and says whether there was one', () => {
    const el = element(900, 1000);
    el.id = 'target';
    el.tabIndex = -1;
    document.body.append(el);
    expect(scroll.revealById('target')).toBe(true);
    expect(document.activeElement).toBe(el);
    expect(scroll.revealById('missing')).toBe(false);
    el.remove();
  });

  describe('going to a draft', () => {
    function place(id: string): HTMLElement {
      const el = element(900, 1000);
      el.id = id;
      el.tabIndex = -1;
      document.body.append(el);
      return el;
    }

    afterEach(() => {
      document.body.replaceChildren();
    });

    it("goes to the draft's card", () => {
      const card = place('pob-draft-d1');
      place('pob-drafts');
      scroll.revealDraft('d1');
      expect(document.activeElement).toBe(card);
    });

    it('goes to the drafts column when the card is not on the page', () => {
      const column = place('pob-drafts');
      scroll.revealDraft('d1');
      expect(document.activeElement).toBe(column);
    });
  });
});
