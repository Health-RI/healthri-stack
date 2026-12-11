import { TestBed } from '@angular/core/testing';
import type { DifficultyLevel } from '../../core/chat.model';
import { PointsInfo } from './points-info';

const levels: DifficultyLevel[] = [
  { points: 1, effort: '2 hours' },
  { points: 3, effort: '1 day' },
  { points: 7, effort: '4 days' },
];

describe('PointsInfo', () => {
  function render() {
    const fixture = TestBed.createComponent(PointsInfo);
    fixture.componentRef.setInput('levels', levels);
    fixture.componentRef.setInput('panelId', 'info-1');
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const toggle = host.querySelector<HTMLButtonElement>('button');
    if (toggle === null) {
      throw new Error('the info icon has no button');
    }
    const panel = () => host.querySelector('#info-1');
    const click = (target: HTMLElement) => {
      target.click();
      fixture.detectChanges();
    };
    return { fixture, host, toggle, panel, click };
  }

  it('is closed until the icon is clicked, and says what it opens', () => {
    const { toggle, panel } = render();

    expect(toggle.getAttribute('aria-label')).toBe('What the story points mean');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBe('info-1');
    expect(panel()).toBeNull();
  });

  it('lists every level with its effort, and says the times take AI usage into account', () => {
    const { toggle, panel, click } = render();

    click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const rows = [...(panel()?.querySelectorAll('tbody tr') ?? [])].map((row) =>
      [...row.children].map((cell) => cell.textContent.trim()),
    );
    expect(rows).toEqual([
      ['1', '2 hours'],
      ['3', '1 day'],
      ['7', '4 days'],
    ]);
    expect(panel()?.textContent).toContain('takes the use of AI into account');
  });

  it('closes when the icon is clicked again', () => {
    const { toggle, panel, click } = render();

    click(toggle);
    click(toggle);

    expect(panel()).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('closes on Escape', () => {
    const { fixture, host, toggle, panel, click } = render();

    click(toggle);
    host.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();

    expect(panel()).toBeNull();
  });

  it('closes on a click outside it, but not on a click inside the panel', () => {
    const { fixture, toggle, panel, click } = render();
    click(toggle);

    const inside = panel()?.querySelector<HTMLElement>('p');
    if (!inside) {
      throw new Error('the panel has no note');
    }
    click(inside);
    expect(panel()).not.toBeNull();

    document.body.click();
    fixture.detectChanges();
    expect(panel()).toBeNull();
  });
});
