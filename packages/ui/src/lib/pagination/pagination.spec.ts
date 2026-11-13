import { TestBed } from '@angular/core/testing';
import { Pagination, type PaginationLabels } from './pagination';

const LABELS: PaginationLabels = { previous: 'Previous', next: 'Next', page: 'Page' };

function setup(page: number, total: number, pageSize = 25) {
  const fixture = TestBed.createComponent(Pagination);
  fixture.componentRef.setInput('ariaLabel', 'Pages of resources');
  fixture.componentRef.setInput('labels', LABELS);
  fixture.componentRef.setInput('page', page);
  fixture.componentRef.setInput('pageSize', pageSize);
  fixture.componentRef.setInput('total', total);
  const emitted: number[] = [];
  fixture.componentInstance.pageChange.subscribe((value) => emitted.push(value));
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const buttons = () => Array.from(root.querySelectorAll('button'));
  const button = (name: string) => buttons().find((b) => b.textContent.trim() === name);
  return { fixture, root, emitted, buttons, button };
}

describe('Pagination', () => {
  it('renders nothing when everything fits on one page', () => {
    const { root } = setup(1, 25);
    expect(root.querySelector('nav')).toBeNull();
  });

  it('is a labelled navigation landmark', () => {
    const { root } = setup(1, 100);
    expect(root.querySelector('nav')?.getAttribute('aria-label')).toBe('Pages of resources');
  });

  it('offers previous, the page numbers and next, with a gap for the pages left out', () => {
    const { buttons, root } = setup(10, 508);
    expect(buttons().map((b) => b.textContent.trim())).toEqual([
      'Previous',
      '1',
      '9',
      '10',
      '11',
      '21',
      'Next',
    ]);
    expect(root.querySelectorAll('.ui-pagination__gap')).toHaveLength(2);
  });

  it('marks only the current page with aria-current and names each page for a screen reader', () => {
    const { buttons } = setup(2, 100);
    const pages = buttons().filter((b) => b.classList.contains('ui-pagination__button--page'));
    expect(pages.map((b) => b.getAttribute('aria-current'))).toEqual([null, 'page', null, null]);
    expect(pages.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Page 1',
      'Page 2',
      'Page 3',
      'Page 4',
    ]);
  });

  it('disables previous on the first page and next on the last', () => {
    const first = setup(1, 100);
    expect(first.button('Previous')?.disabled).toBe(true);
    expect(first.button('Next')?.disabled).toBe(false);

    const last = setup(4, 100);
    expect(last.button('Next')?.disabled).toBe(true);
    expect(last.button('Previous')?.disabled).toBe(false);
  });

  it('emits the page asked for', () => {
    const { button, emitted } = setup(2, 100);
    button('Next')?.click();
    button('Previous')?.click();
    button('4')?.click();
    expect(emitted).toEqual([3, 1, 4]);
  });

  it('does not emit for the page already shown', () => {
    const { button, emitted } = setup(2, 100);
    button('2')?.click();
    expect(emitted).toEqual([]);
  });

  it('shows the nearest page for a page that does not exist', () => {
    const { buttons } = setup(99, 100);
    const current = buttons().find((b) => b.getAttribute('aria-current') === 'page');
    expect(current?.textContent.trim()).toBe('4');
  });
});
