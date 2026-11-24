import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { DetailPanel, type DetailPanelLabels, type DetailPanelState } from './detail-panel';

const LABELS: DetailPanelLabels = {
  close: 'Close',
  back: 'Back to the list',
  loading: 'Loading…',
};

@Component({
  imports: [DetailPanel],
  templateUrl: './detail-panel.spec.host.html',
})
class TestHost {
  readonly labels = LABELS;
  readonly open = signal(false);
  readonly state = signal<DetailPanelState>('empty');
  readonly heading = signal<string | null>(null);
  dismissals = 0;

  onDismiss(): void {
    this.dismissals += 1;
    this.open.set(false);
  }
}

describe('DetailPanel', () => {
  let fixture: ComponentFixture<TestHost>;
  let host: TestHost;

  function query<T extends Element>(selector: string): T | null {
    return fixture.nativeElement.querySelector(selector) as T | null;
  }

  function aside(): HTMLElement {
    const element = query<HTMLElement>('aside');
    if (element === null) {
      throw new Error('No aside');
    }
    return element;
  }

  function status(): string {
    return aside().querySelector('[role="status"]')?.textContent?.trim() ?? '';
  }

  async function render(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
  }

  function escape(handledAlready = false): void {
    const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    if (handledAlready) {
      event.preventDefault();
    }
    document.dispatchEvent(event);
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

  it('is a named complementary region', () => {
    expect(aside().getAttribute('aria-label')).toBe('Selected agent');
  });

  it('shows the projected empty state while nothing is selected, and not the content', () => {
    expect(query('[uiDetailPanelEmpty]')?.textContent).toBe('Nothing selected');
    expect(query('.content')).toBeNull();
    expect(aside().classList).toContain('ui-detail-panel--empty');
  });

  it('covers the content and says so while loading', async () => {
    host.open.set(true);
    host.state.set('loading');
    await render();
    expect(query('.content')).not.toBeNull();
    expect(query('.ui-detail-panel__loading')).not.toBeNull();
    expect(aside().getAttribute('aria-busy')).toBe('true');
    expect(status()).toBe('Loading…');
  });

  it('shows the loaded content with its heading', async () => {
    host.open.set(true);
    host.state.set('loaded');
    host.heading.set('Leiden University Medical Center');
    await render();
    expect(query('.content')).not.toBeNull();
    expect(query('[uiDetailPanelEmpty]')).toBeNull();
    expect(query('.ui-detail-panel__loading')).toBeNull();
    expect(aside().getAttribute('aria-busy')).toBeNull();
    expect(status()).toBe('');
    expect(query('h2')?.textContent).toBe('Leiden University Medical Center');
  });

  it('marks the host open', async () => {
    const panel = query<HTMLElement>('ui-detail-panel');
    expect(panel?.classList).not.toContain('ui-detail-panel--open');
    host.open.set(true);
    await render();
    expect(panel?.classList).toContain('ui-detail-panel--open');
  });

  it('asks to close from the close icon and from the back button', async () => {
    host.open.set(true);
    await render();
    query<HTMLButtonElement>('.ui-detail-panel__close')?.click();
    expect(host.dismissals).toBe(1);
    expect(query('.ui-detail-panel__close')?.getAttribute('aria-label')).toBe('Close');

    host.open.set(true);
    await render();
    const back = query<HTMLButtonElement>('.ui-detail-panel__back');
    expect(back?.textContent?.trim()).toBe('Back to the list');
    back?.click();
    expect(host.dismissals).toBe(2);
  });

  it('asks to close on Escape while open, and not while closed', async () => {
    escape();
    expect(host.dismissals).toBe(0);

    host.open.set(true);
    await render();
    escape();
    expect(host.dismissals).toBe(1);
  });

  it('leaves an Escape that something else already handled alone', async () => {
    host.open.set(true);
    await render();
    escape(true);
    expect(host.dismissals).toBe(0);
  });

  it('gives focus back to the row that opened it once it dismissals', async () => {
    const row = query<HTMLButtonElement>('.row');
    row?.focus();
    row?.click();
    host.state.set('loaded');
    await render();
    query<HTMLButtonElement>('.ui-detail-panel__close')?.focus();

    query<HTMLButtonElement>('.ui-detail-panel__close')?.click();
    await render();
    expect(document.activeElement).toBe(row);
  });

  it('moves focus to the back button when it takes the whole screen', async () => {
    const realStyle = window.getComputedStyle.bind(window);
    const style = jest.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
      const computed = realStyle(element);
      return element.tagName === 'ASIDE'
        ? ({ ...computed, position: 'fixed' } as CSSStyleDeclaration)
        : computed;
    });
    const row = query<HTMLButtonElement>('.row');
    row?.focus();
    row?.click();
    await render();
    expect(document.activeElement).toBe(query('.ui-detail-panel__back'));
    style.mockRestore();
  });

  it('leaves focus where it is beside the list on a wide screen', async () => {
    const row = query<HTMLButtonElement>('.row');
    row?.focus();
    row?.click();
    await render();
    expect(document.activeElement).toBe(row);
  });
});
