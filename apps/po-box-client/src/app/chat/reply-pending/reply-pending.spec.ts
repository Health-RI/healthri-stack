import { TestBed } from '@angular/core/testing';
import { ReplyPending, SLOW_REPLY_MS } from './reply-pending';

describe('ReplyPending', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function render() {
    const fixture = TestBed.createComponent(ReplyPending);
    fixture.detectChanges();
    return fixture;
  }

  it('says it is drafting, with dots hidden from screen readers', () => {
    const host = render().nativeElement as HTMLElement;
    expect(host.textContent).toContain('Drafting…');
    expect(host.querySelector('.pending__dots')?.getAttribute('aria-hidden')).toBe('true');
    expect(host.textContent).not.toContain('Still working');
  });

  it('says a reply can take up to a minute once it has taken a while', () => {
    const fixture = render();
    jest.advanceTimersByTime(SLOW_REPLY_MS - 1);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Still working');

    jest.advanceTimersByTime(1);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Still working. A reply can take up to a minute.',
    );
  });

  it('stops its timer when the reply comes and it goes away', () => {
    const fixture = render();
    expect(jest.getTimerCount()).toBe(1);
    fixture.destroy();
    expect(jest.getTimerCount()).toBe(0);
  });
});
