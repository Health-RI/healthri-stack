import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { Toast, type ToastLabels, type ToastMessage } from './toast';

const LABELS: ToastLabels = {
  region: 'Notifications',
  dismiss: 'Dismiss',
  level: { success: 'Success', error: 'Error', info: 'Information' },
};

const SAVED: ToastMessage = { id: 'saved', level: 'success', text: 'Dataset saved' };
const FAILED: ToastMessage = {
  id: 'failed',
  level: 'error',
  text: 'Could not delete the distribution',
};
const INFO: ToastMessage = {
  id: 'info',
  level: 'info',
  text: 'A newer schema version is available',
  duration: 10000,
};

@Component({
  imports: [Toast],
  templateUrl: './toast.spec.host.html',
})
class TestHost {
  readonly labels = LABELS;
  readonly toasts = signal<readonly ToastMessage[]>([]);
  readonly dismissed: string[] = [];

  onDismiss(id: string): void {
    this.dismissed.push(id);
    this.toasts.update((toasts) => toasts.filter((toast) => toast.id !== id));
  }
}

describe('Toast', () => {
  let fixture: ComponentFixture<TestHost>;
  let host: TestHost;

  function stack(): HTMLElement {
    return fixture.nativeElement.querySelector('ui-toast');
  }

  function items(): HTMLElement[] {
    return Array.from(stack().querySelectorAll('li'));
  }

  function item(id: string): HTMLElement {
    const index = host.toasts().findIndex((toast) => toast.id === id);
    const element = items().at(index);
    if (index < 0 || element === undefined) {
      throw new Error(`No toast ${id}`);
    }
    return element;
  }

  function region(role: 'status' | 'alert'): string[] {
    return Array.from(stack().querySelectorAll(`[role="${role}"] p`)).map(
      (p) => p.textContent?.trim() ?? '',
    );
  }

  function animationEnd(target: Element): void {
    target.dispatchEvent(new Event('animationend', { bubbles: true }));
  }

  async function show(...toasts: ToastMessage[]): Promise<void> {
    host.toasts.set(toasts);
    fixture.detectChanges();
    await fixture.whenStable();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    host = fixture.componentInstance;
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  afterEach(() => {
    fixture.nativeElement.remove();
  });

  it('is a named region with both live regions in place before any message', () => {
    expect(stack().getAttribute('role')).toBe('region');
    expect(stack().getAttribute('aria-label')).toBe('Notifications');
    expect(stack().querySelector('[role="status"]')).not.toBeNull();
    expect(stack().querySelector('[role="alert"]')).not.toBeNull();
    expect(items()).toHaveLength(0);
  });

  it('renders each message with its level, read before the text, and a close button', async () => {
    await show(SAVED, FAILED, INFO);
    expect(items()).toHaveLength(3);
    expect(item('saved').classList).toContain('ui-toast__item--success');
    expect(item('failed').classList).toContain('ui-toast__item--error');
    expect(item('info').classList).toContain('ui-toast__item--info');
    expect(item('failed').querySelector('p')?.textContent?.trim()).toBe(
      'Error: Could not delete the distribution',
    );
    expect(item('saved').querySelector('button')?.getAttribute('aria-label')).toBe('Dismiss');
  });

  it('announces success and info politely, and an error assertively', async () => {
    await show(SAVED, FAILED, INFO);
    expect(region('status')).toEqual([
      'Success: Dataset saved',
      'Information: A newer schema version is available',
    ]);
    expect(region('alert')).toEqual(['Error: Could not delete the distribution']);
  });

  it('runs each timer for its own duration, or the stack one', async () => {
    await show(SAVED, INFO);
    const timer = (id: string): HTMLElement | null => item(id).querySelector('.ui-toast__timer');
    expect(timer('saved')?.style.animationDuration).toBe('4000ms');
    expect(timer('info')?.style.animationDuration).toBe('10000ms');
  });

  it('fades a message whose time is up, then dismisses it', async () => {
    await show(SAVED, FAILED);
    const saved = item('saved');
    const timer = saved.querySelector('.ui-toast__timer');
    if (timer === null) {
      throw new Error('No timer');
    }
    animationEnd(timer);
    fixture.detectChanges();
    expect(saved.classList).toContain('ui-toast__item--leaving');
    expect(host.dismissed).toEqual([]);

    animationEnd(saved);
    fixture.detectChanges();
    expect(host.dismissed).toEqual(['saved']);
    expect(items()).toHaveLength(1);
  });

  it('shows a message that reuses the id of one that has already faded away', async () => {
    await show(SAVED);
    const first = item('saved');
    const timer = first.querySelector('.ui-toast__timer');
    if (timer === null) {
      throw new Error('No timer');
    }
    animationEnd(timer);
    fixture.detectChanges();
    animationEnd(first);
    fixture.detectChanges();
    expect(items()).toHaveLength(0);

    await show(SAVED);
    expect(item('saved').classList).not.toContain('ui-toast__item--leaving');
  });

  it('does not take the end of the entrance for the end of the fade', async () => {
    await show(SAVED);
    animationEnd(item('saved'));
    expect(host.dismissed).toEqual([]);
  });

  it('dismisses a message at once from its close button, focusing the next one', async () => {
    await show(SAVED, FAILED);
    const close = item('saved').querySelector('button');
    close?.focus();
    close?.click();
    fixture.detectChanges();
    expect(host.dismissed).toEqual(['saved']);
    expect(document.activeElement).toBe(item('failed').querySelector('button'));
  });
});
