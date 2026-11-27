import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { Drawer, type DrawerDismissReason, type DrawerLabels } from './drawer';

const LABELS: DrawerLabels = { close: 'Close', loading: 'Loading…' };

@Component({
  imports: [Drawer],
  templateUrl: './drawer.spec.host.html',
})
class TestHost {
  readonly labels = LABELS;
  readonly open = signal(false);
  readonly nestedOpen = signal(false);
  readonly closeOnDismiss = signal(true);
  readonly loading = signal(false);
  readonly reasons: DrawerDismissReason[] = [];
}

describe('Drawer', () => {
  let fixture: ComponentFixture<TestHost>;

  beforeAll(() => {
    // jsdom has <dialog> but not its modal behaviour; this is just enough of it.
    const proto = HTMLDialogElement.prototype;
    if (typeof proto.showModal !== 'function') {
      proto.showModal = function showModal(this: HTMLDialogElement): void {
        this.setAttribute('open', '');
      };
    }
    if (typeof proto.close !== 'function') {
      proto.close = function close(this: HTMLDialogElement): void {
        this.removeAttribute('open');
        this.dispatchEvent(new Event('close'));
      };
    }
  });

  function dialogs(): HTMLDialogElement[] {
    return [...fixture.nativeElement.querySelectorAll('dialog')];
  }

  function outer(): HTMLDialogElement {
    return dialogs()[0];
  }

  async function render(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    await render();
  });

  it('stays closed until opened, then opens as a modal dialog named by its title', async () => {
    expect(outer().open).toBe(false);
    fixture.componentInstance.open.set(true);
    await render();
    expect(outer().open).toBe(true);
    const titleId = outer().getAttribute('aria-labelledby');
    expect(titleId).toBeTruthy();
    expect(fixture.nativeElement.querySelector(`#${titleId}`)?.textContent?.trim()).toBe(
      'Publisher',
    );
  });

  it('projects the body and the footer actions in their places', () => {
    expect(outer().querySelector('.drawer__body .content')?.textContent).toBe('Health-RI');
    expect(outer().querySelector('.drawer__footer .save')).not.toBeNull();
  });

  it('closes from its close button, reporting why', async () => {
    fixture.componentInstance.open.set(true);
    await render();
    outer().querySelector<HTMLButtonElement>('.drawer__close')?.click();
    await render();
    expect(fixture.componentInstance.open()).toBe(false);
    expect(outer().open).toBe(false);
    expect(fixture.componentInstance.reasons).toEqual(['close-button']);
  });

  it('closes on Escape instead of letting the browser close it', async () => {
    fixture.componentInstance.open.set(true);
    await render();
    const cancel = new Event('cancel', { cancelable: true });
    outer().dispatchEvent(cancel);
    await render();
    expect(cancel.defaultPrevented).toBe(true);
    expect(fixture.componentInstance.open()).toBe(false);
    expect(fixture.componentInstance.reasons).toEqual(['escape']);
  });

  it('closes on a click on its backdrop, but not on one inside the panel', async () => {
    fixture.componentInstance.open.set(true);
    await render();
    outer().querySelector<HTMLElement>('.drawer__body')?.click();
    await render();
    expect(fixture.componentInstance.open()).toBe(true);

    outer().dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    outer().click();
    await render();
    expect(fixture.componentInstance.open()).toBe(false);
    expect(fixture.componentInstance.reasons).toEqual(['backdrop']);
  });

  it('keeps a press that began inside the panel from dismissing when it ends on the backdrop', async () => {
    fixture.componentInstance.open.set(true);
    await render();
    // Selecting text in a field and letting go over the backdrop: the click lands on the dialog.
    outer()
      .querySelector<HTMLElement>('.drawer__body')
      ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    outer().click();
    await render();
    expect(fixture.componentInstance.open()).toBe(true);
    expect(fixture.componentInstance.reasons).toEqual([]);
  });

  it('leaves the decision to the consumer without closeOnDismiss', async () => {
    fixture.componentInstance.closeOnDismiss.set(false);
    fixture.componentInstance.open.set(true);
    await render();
    outer().querySelector<HTMLButtonElement>('.drawer__close')?.click();
    outer().dispatchEvent(new Event('cancel', { cancelable: true }));
    await render();
    expect(fixture.componentInstance.open()).toBe(true);
    expect(outer().open).toBe(true);
    expect(fixture.componentInstance.reasons).toEqual(['close-button', 'escape']);
  });

  it('follows the browser when it closes the dialog by itself', async () => {
    fixture.componentInstance.open.set(true);
    await render();
    outer().removeAttribute('open');
    outer().dispatchEvent(new Event('close'));
    await render();
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('insets a drawer declared inside another one level further', async () => {
    const [first, second] = fixture.nativeElement.querySelectorAll('ui-drawer');
    expect(first.style.getPropertyValue('--drawer-inset')).toBe('0rem');
    expect(second.style.getPropertyValue('--drawer-inset')).toBe('1.5rem');
    expect(dialogs()[1].classList).toContain('drawer--nested');
    expect(outer().classList).not.toContain('drawer--nested');
  });

  it('shows a status in place of the body while loading', async () => {
    fixture.componentInstance.loading.set(true);
    await render();
    const body = outer().querySelector('.drawer__body');
    expect(body?.getAttribute('aria-busy')).toBe('true');
    expect(body?.querySelector('[role="status"]')?.textContent?.trim()).toBe('Loading…');
    expect(body?.querySelector('.content')).toBeNull();
  });
});
