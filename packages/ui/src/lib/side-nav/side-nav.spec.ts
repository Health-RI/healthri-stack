import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { SideNav, type SideNavLabels } from './side-nav';
import { SideNavBrand } from './side-nav-brand';
import { SideNavGroup } from './side-nav-group';
import { SideNavItem } from './side-nav-item';
import { SideNavLabel } from './side-nav-label';
import { SideNavToggle } from './side-nav-toggle';

const LABELS: SideNavLabels = {
  navigation: 'Main navigation',
  collapse: 'Collapse menu',
  expand: 'Expand menu',
  close: 'Close menu',
};

@Component({
  imports: [SideNav, SideNavBrand, SideNavGroup, SideNavItem, SideNavLabel, SideNavToggle],
  templateUrl: './side-nav.spec.host.html',
})
class TestHost {
  readonly labels = LABELS;
  readonly collapsed = signal(false);
  readonly open = signal(false);
}

describe('SideNav', () => {
  let fixture: ComponentFixture<TestHost>;
  let host: TestHost;

  function query<T extends Element>(selector: string): T {
    const element = fixture.nativeElement.querySelector(selector) as T | null;
    if (element === null) {
      throw new Error(`No ${selector}`);
    }
    return element;
  }

  function sideNav(): HTMLElement {
    return query('ui-side-nav');
  }

  function panel(): HTMLElement {
    return query('.ui-side-nav__panel');
  }

  async function render(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
  }

  /** Opens the overlay the way a user does, from the app's menu button. */
  async function openFromToggle(): Promise<HTMLButtonElement> {
    const toggle = query<HTMLButtonElement>('.ui-side-nav-toggle');
    toggle.focus();
    toggle.click();
    await render();
    return toggle;
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    host = fixture.componentInstance;
    document.body.appendChild(fixture.nativeElement);
    await render();
  });

  afterEach(() => {
    fixture.nativeElement.remove();
  });

  it('is a named navigation landmark holding the projected brand and entries', () => {
    const nav = query<HTMLElement>('nav');
    expect(nav.getAttribute('aria-label')).toBe('Main navigation');
    expect(nav.querySelector('.ui-side-nav__header .ui-side-nav__brand')).not.toBeNull();
    expect(nav.querySelectorAll('a.ui-side-nav__item')).toHaveLength(3);
  });

  it('keeps entries real links and leaves aria-current to the app', () => {
    const current = query<HTMLAnchorElement>('a[aria-current="page"]');
    expect(current.getAttribute('href')).toBe('#descriptions');
    expect(current.querySelector('.ui-side-nav__label')?.textContent).toBe('My descriptions');
  });

  it('names a titled group by its heading, and leaves an untitled one without a role', () => {
    const [main, supporting] = Array.from(
      fixture.nativeElement.querySelectorAll('ui-side-nav-group'),
    ) as HTMLElement[];
    expect(main.getAttribute('role')).toBeNull();
    expect(supporting.getAttribute('role')).toBe('group');
    const headingId = supporting.getAttribute('aria-labelledby') ?? '';
    expect(document.getElementById(headingId)?.textContent).toBe('Supporting');
  });

  it('collapses to the rail and back from its own button, through the model', async () => {
    const button = query<HTMLButtonElement>('.ui-side-nav__collapse');
    expect(button.getAttribute('aria-label')).toBe('Collapse menu');

    button.click();
    await render();
    expect(host.collapsed()).toBe(true);
    expect(sideNav().classList).toContain('ui-side-nav--collapsed');
    expect(button.getAttribute('aria-label')).toBe('Expand menu');

    button.click();
    await render();
    expect(host.collapsed()).toBe(false);
  });

  it('is a plain panel while closed, without a backdrop', () => {
    expect(panel().getAttribute('role')).toBeNull();
    expect(fixture.nativeElement.querySelector('.ui-side-nav__backdrop')).toBeNull();
  });

  it('opens from the toggle as a modal dialog and moves focus to its close button', async () => {
    const toggle = query<HTMLButtonElement>('.ui-side-nav-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBe(panel().id);

    await openFromToggle();
    expect(host.open()).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(panel().getAttribute('role')).toBe('dialog');
    expect(panel().getAttribute('aria-modal')).toBe('true');
    expect(panel().getAttribute('aria-label')).toBe('Main navigation');
    expect(document.activeElement).toBe(query('.ui-side-nav__close'));
  });

  it('closes on Escape and gives focus back to the toggle', async () => {
    const toggle = await openFromToggle();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    await render();
    expect(host.open()).toBe(false);
    expect(document.activeElement).toBe(toggle);
  });

  it('leaves an Escape that something inside already handled alone', async () => {
    await openFromToggle();
    const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    escape.preventDefault();
    document.dispatchEvent(escape);
    await render();
    expect(host.open()).toBe(true);
  });

  it('closes from the backdrop and from its close button', async () => {
    await openFromToggle();
    query<HTMLElement>('.ui-side-nav__backdrop').click();
    await render();
    expect(host.open()).toBe(false);

    await openFromToggle();
    query<HTMLButtonElement>('.ui-side-nav__close').click();
    await render();
    expect(host.open()).toBe(false);
  });

  it('closes when an entry is followed', async () => {
    await openFromToggle();
    query<HTMLAnchorElement>('a[href="#datasets"]').click();
    await render();
    expect(host.open()).toBe(false);
  });

  it('keeps Tab inside the open overlay', async () => {
    await openFromToggle();
    const outside = query<HTMLButtonElement>('.outside');
    const lastLink = query<HTMLAnchorElement>('a[href="#agents"]');
    lastLink.focus();
    lastLink.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: outside }));
    expect(document.activeElement).toBe(query('.ui-side-nav__close'));
  });

  it('does not hold on to focus while closed', async () => {
    const outside = query<HTMLButtonElement>('.outside');
    const lastLink = query<HTMLAnchorElement>('a[href="#agents"]');
    lastLink.focus();
    lastLink.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: outside }));
    expect(document.activeElement).toBe(lastLink);
  });
});
