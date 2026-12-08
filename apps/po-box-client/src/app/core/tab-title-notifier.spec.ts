import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { TabTitleNotifier } from './tab-title-notifier';

describe('TabTitleNotifier', () => {
  let visibility: DocumentVisibilityState;
  let title: Title;
  let notifier: TabTitleNotifier;

  /** jsdom's page is always visible; this lets a spec say otherwise, and tell the page so. */
  function setVisibility(state: DocumentVisibilityState): void {
    visibility = state;
    document.dispatchEvent(new Event('visibilitychange'));
  }

  beforeEach(() => {
    visibility = 'visible';
    jest.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    title = TestBed.inject(Title);
    title.setTitle('PO Box');
    notifier = TestBed.inject(TabTitleNotifier);
  });

  afterEach(() => {
    // Back to a visible page, so no listener from one spec is left waiting in the next.
    setVisibility('visible');
    jest.restoreAllMocks();
  });

  it('leaves the title alone while the person is looking at the page', () => {
    notifier.notify('New reply');
    expect(title.getTitle()).toBe('PO Box');
  });

  it('puts the note in front of the title while the page is hidden, and removes it on return', () => {
    setVisibility('hidden');
    notifier.notify('New reply');
    expect(title.getTitle()).toBe('New reply · PO Box');

    setVisibility('visible');
    expect(title.getTitle()).toBe('PO Box');
  });

  it('replaces an earlier note instead of stacking a second one', () => {
    setVisibility('hidden');
    notifier.notify('New reply');
    notifier.notify('New reply');
    expect(title.getTitle()).toBe('New reply · PO Box');

    setVisibility('visible');
    expect(title.getTitle()).toBe('PO Box');
  });

  it('notes again after the person came back and left once more', () => {
    setVisibility('hidden');
    notifier.notify('New reply');
    setVisibility('visible');
    setVisibility('hidden');
    expect(title.getTitle()).toBe('PO Box');
    notifier.notify('New reply');
    expect(title.getTitle()).toBe('New reply · PO Box');
  });
});
