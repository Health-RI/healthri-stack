import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { MaturityCategory } from '../maturity-meter/maturity-meter';
import {
  SectionIndex,
  type SectionIndexLabels,
  type SectionIndexLayout,
  type SectionIndexSection,
} from './section-index';

const LABELS: SectionIndexLabels = {
  navigation: 'Form sections',
  toggle: 'Section',
  invalid: 'Invalid fields:',
  open: {
    mandatory: 'Open mandatory fields:',
    recommended: 'Open recommended fields:',
    optional: 'Open optional fields:',
  },
};

const SECTIONS: readonly SectionIndexSection[] = [
  { id: 'spec-general', title: 'General', invalid: 2, open: { mandatory: 1 } },
  { id: 'spec-coverage', title: 'Coverage', open: { mandatory: 3, optional: 4 } },
  { id: 'spec-access', title: 'Access' },
];

/** A stand-in for the browser's IntersectionObserver, driven by the test. */
class FakeIntersectionObserver {
  static latest: FakeIntersectionObserver | null = null;
  readonly observed: Element[] = [];
  disconnected = false;

  constructor(
    private readonly callback: IntersectionObserverCallback,
    readonly options?: IntersectionObserverInit,
  ) {
    FakeIntersectionObserver.latest = this;
  }

  observe(element: Element): void {
    this.observed.push(element);
  }

  disconnect(): void {
    this.disconnected = true;
  }

  /** Reports which observed sections are now in view and which have left. */
  report(changes: Record<string, boolean>): void {
    const entries = Object.entries(changes).map(
      ([id, isIntersecting]) =>
        ({
          target: document.getElementById(id),
          isIntersecting,
        }) as unknown as IntersectionObserverEntry,
    );
    this.callback(entries, this as unknown as IntersectionObserver);
  }
}

@Component({
  imports: [SectionIndex],
  templateUrl: './section-index.spec.host.html',
})
class TestHost {
  readonly labels = LABELS;
  readonly sections = signal<readonly SectionIndexSection[]>(SECTIONS);
  readonly layout = signal<SectionIndexLayout>('sidebar');
  readonly shown = signal<readonly MaturityCategory[]>([]);
  readonly active = signal<string | null>(null);
}

describe('SectionIndex', () => {
  let fixture: ComponentFixture<TestHost>;
  let scrollIntoView: jest.Mock;

  function nav(): HTMLElement {
    return fixture.nativeElement.querySelector('nav');
  }

  function links(): HTMLAnchorElement[] {
    return [...nav().querySelectorAll<HTMLAnchorElement>('.section-index__link')];
  }

  function toggle(): HTMLButtonElement {
    return nav().querySelector('.section-index__toggle') as HTMLButtonElement;
  }

  function spy(): FakeIntersectionObserver {
    const observer = FakeIntersectionObserver.latest;
    if (!observer) {
      throw new Error('no observer');
    }
    return observer;
  }

  beforeEach(async () => {
    FakeIntersectionObserver.latest = null;
    window.IntersectionObserver =
      FakeIntersectionObserver as unknown as typeof IntersectionObserver;
    scrollIntoView = jest.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('is a named navigation landmark linking to every section, led by the projected content', () => {
    expect(nav().getAttribute('aria-label')).toBe('Form sections');
    expect(links().map((link) => link.getAttribute('href'))).toEqual([
      '#spec-general',
      '#spec-coverage',
      '#spec-access',
    ]);
    expect(nav().querySelector('.section-index__lead .lead')).not.toBeNull();
  });

  it('counts the invalid fields in a red chip, read with its label, and reddens the title', () => {
    const general = links()[0];
    expect(general.classList).toContain('section-index__link--error');
    expect(general.querySelector('.section-index__error')?.textContent?.trim()).toBe(
      'Invalid fields: 2',
    );
    expect(links()[1].querySelector('.section-index__error')).toBeNull();
    expect(links()[1].classList).not.toContain('section-index__link--error');
  });

  it('counts open fields only for the categories shown', () => {
    expect(nav().querySelector('.section-index__open')).toBeNull();
    fixture.componentInstance.shown.set(['mandatory', 'optional']);
    fixture.detectChanges();
    const chips = [...links()[1].querySelectorAll('.section-index__open')].map((chip) =>
      chip.textContent?.trim(),
    );
    expect(chips).toEqual(['Open mandatory fields: 3', 'Open optional fields: 4']);
    expect(links()[2].querySelector('.section-index__open')).toBeNull();
  });

  it('observes every section and marks the first one in view as active', () => {
    expect(spy().observed.map((element) => element.id)).toEqual([
      'spec-general',
      'spec-coverage',
      'spec-access',
    ]);
    spy().report({ 'spec-coverage': true, 'spec-access': true });
    fixture.detectChanges();
    expect(fixture.componentInstance.active()).toBe('spec-coverage');
    expect(links()[1].getAttribute('aria-current')).toBe('location');
    expect(links()[1].classList).toContain('section-index__link--active');
    expect(links()[0].getAttribute('aria-current')).toBeNull();

    spy().report({ 'spec-coverage': false });
    fixture.detectChanges();
    expect(fixture.componentInstance.active()).toBe('spec-access');
  });

  it('does not observe again when only a count changes', () => {
    const observer = spy();
    fixture.componentInstance.sections.set(SECTIONS.map((section) => ({ ...section, invalid: 0 })));
    fixture.detectChanges();
    expect(spy()).toBe(observer);
    expect(observer.disconnected).toBe(false);
  });

  it('scrolls to a clicked section, focuses it and keeps it active while the scroll passes others', () => {
    jest.useFakeTimers();
    links()[2].click();
    fixture.detectChanges();
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    expect(document.activeElement?.id).toBe('spec-access');
    expect(fixture.componentInstance.active()).toBe('spec-access');

    spy().report({ 'spec-coverage': true });
    expect(fixture.componentInstance.active()).toBe('spec-access');

    jest.advanceTimersByTime(1000);
    spy().report({ 'spec-coverage': true });
    expect(fixture.componentInstance.active()).toBe('spec-coverage');
  });

  it('follows the scrollspy again once the scroll has ended', () => {
    links()[2].click();
    document.dispatchEvent(new Event('scrollend'));
    spy().report({ 'spec-general': true });
    expect(fixture.componentInstance.active()).toBe('spec-general');
  });

  it('leaves a modified click to the browser', () => {
    links()[1].dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(fixture.componentInstance.active()).toBeNull();
  });

  describe('as a dropdown', () => {
    beforeEach(() => {
      fixture.componentInstance.layout.set('dropdown');
      fixture.componentInstance.active.set('spec-coverage');
      fixture.detectChanges();
    });

    it('names the section in view and the total of invalid fields on its button', () => {
      expect(toggle().textContent?.replace(/\s+/g, ' ').trim()).toBe(
        'Section Coverage Invalid fields: 2',
      );
      expect(toggle().getAttribute('aria-controls')).toBe(
        nav().querySelector('.section-index__list')?.id,
      );
    });

    it('opens on its button and closes when a section is chosen', () => {
      expect(toggle().getAttribute('aria-expanded')).toBe('false');
      toggle().click();
      fixture.detectChanges();
      expect(toggle().getAttribute('aria-expanded')).toBe('true');
      expect(nav().classList).toContain('section-index--expanded');

      links()[0].click();
      fixture.detectChanges();
      expect(toggle().getAttribute('aria-expanded')).toBe('false');
    });

    it('closes on Escape and gives focus back to its button', () => {
      toggle().click();
      fixture.detectChanges();
      links()[0].focus();
      links()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.detectChanges();
      expect(toggle().getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(toggle());
    });

    it('closes when focus leaves the index', () => {
      toggle().click();
      fixture.detectChanges();
      toggle().dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
      fixture.detectChanges();
      expect(toggle().getAttribute('aria-expanded')).toBe('false');
    });
  });

  it('renders nothing without sections', () => {
    fixture.componentInstance.sections.set([]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('nav')).toBeNull();
  });
});
