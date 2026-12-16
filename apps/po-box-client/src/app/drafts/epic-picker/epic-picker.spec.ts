import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import type { EpicPage, EpicView } from '../../core/chat.model';
import { EpicService } from '../../core/epic.service';
import { EpicPicker } from './epic-picker';

const page: EpicPage = {
  items: [
    { project_key: 'IMPL', key: 'IMPL-1', summary: 'Metadata automation' },
    { project_key: 'IMPL', key: 'IMPL-2', summary: 'XNAT to FAIR Data Point' },
  ],
  total: 14,
  page: 1,
  page_size: 10,
};

describe('EpicPicker', () => {
  let list: jest.Mock;

  function render(answer: (text: string) => EpicPage = () => page, namesBoards = false) {
    list = jest.fn((_productId: string, query: { text: string }) => of(answer(query.text)));
    TestBed.configureTestingModule({ providers: [{ provide: EpicService, useValue: { list } }] });
    const fixture = TestBed.createComponent(EpicPicker);
    fixture.componentRef.setInput('productId', 'alpha');
    fixture.componentRef.setInput('namesBoards', namesBoards);
    fixture.detectChanges();
    return fixture;
  }

  it("shows one short page of the product's open epics and how many there are", async () => {
    const fixture = render();
    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent;
    expect(text).toContain('IMPL-1');
    expect(text).toContain('XNAT to FAIR Data Point');
    expect(text).toContain('Showing 2 of 14');
    expect(list).toHaveBeenCalledWith('alpha', { text: '', pageSize: 10 });
  });

  it('names no board while every epic is on the same one', async () => {
    const fixture = render();
    await fixture.whenStable();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('board');
  });

  it('names the board of each epic when the product has several, since the epic decides it', async () => {
    const fixture = render(
      () => ({
        ...page,
        items: [
          { project_key: 'IMG', key: 'IMG-1', summary: 'Metadata automation' },
          { project_key: 'IMPL', key: 'IMPL-1', summary: 'Metadata automation' },
        ],
      }),
      true,
    );
    await fixture.whenStable();
    fixture.detectChanges();

    const options = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].map(
      (button) => button.textContent.replace(/\s+/g, ' ').trim(),
    );
    expect(options).toEqual([
      'IMG-1 Metadata automation IMG board',
      'IMPL-1 Metadata automation IMPL board',
    ]);
  });

  it('still names the board when the epics on screen all happen to be on one of them', async () => {
    // A page or a search can hold one board's epics only; the person must still see which it is.
    const fixture = render(() => page, true);
    await fixture.whenStable();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('IMPL board');
  });

  it('emits the epic the person clicks', async () => {
    const fixture = render();
    await fixture.whenStable();
    fixture.detectChanges();
    const chosen: EpicView[] = [];
    fixture.componentInstance.chosen.subscribe((epic) => chosen.push(epic));

    const second = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')][1];
    second.click();

    expect(chosen).toEqual([page.items[1]]);
  });

  describe('typing a search', () => {
    const one: EpicPage = { items: [page.items[1]], total: 1, page: 1, page_size: 10 };
    const none: EpicPage = { items: [], total: 0, page: 1, page_size: 10 };
    const byText = (text: string): EpicPage => {
      if (text === '') {
        return page;
      }
      return text === 'xnat' ? one : none;
    };

    function type(fixture: ReturnType<typeof render>, text: string): HTMLInputElement {
      const input = (fixture.nativeElement as HTMLElement).querySelector('input');
      if (input === null) {
        throw new Error('no search box');
      }
      input.value = text;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      return input;
    }

    function settle(fixture: ReturnType<typeof render>): void {
      jest.advanceTimersByTime(1000);
      fixture.detectChanges();
    }

    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('says it is searching, not that nothing matches, until the answer for the new text is in', () => {
      const fixture = render(byText);
      settle(fixture);
      type(fixture, 'zzz');
      settle(fixture);
      expect((fixture.nativeElement as HTMLElement).textContent).toContain('No open epics match');

      type(fixture, 'xnat');

      const text = (fixture.nativeElement as HTMLElement).textContent;
      expect(text).toContain('Searching…');
      expect(text).not.toContain('No open epics match');
      settle(fixture);
      expect((fixture.nativeElement as HTMLElement).textContent).toContain(
        'XNAT to FAIR Data Point',
      );
    });

    it('chooses the epic on Enter when exactly one matches', () => {
      const fixture = render(byText);
      const chosen: EpicView[] = [];
      fixture.componentInstance.chosen.subscribe((epic) => chosen.push(epic));
      const input = type(fixture, 'xnat');
      settle(fixture);

      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

      expect(chosen).toEqual([page.items[1]]);
    });

    it('chooses nothing on Enter when several match, or while still searching', () => {
      const fixture = render(byText);
      const chosen: EpicView[] = [];
      fixture.componentInstance.chosen.subscribe((epic) => chosen.push(epic));
      settle(fixture);
      const input = type(fixture, '');
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

      type(fixture, 'xnat');
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

      expect(chosen).toEqual([]);
    });
  });
});
