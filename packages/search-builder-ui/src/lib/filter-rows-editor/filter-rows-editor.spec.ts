import { TestBed } from '@angular/core/testing';
import { createEmptyFilterRow } from '@health-ri/search-builder';
import { of } from 'rxjs';
import { FilterRowsEditor, type RowPatch } from './filter-rows-editor';

describe('FilterRowsEditor', () => {
  function setup(rowCount = 1) {
    const fixture = TestBed.createComponent(FilterRowsEditor);
    const rows = Array.from({ length: rowCount }, () => createEmptyFilterRow());
    fixture.componentRef.setInput('rows', rows);
    fixture.componentRef.setInput('fields', []);
    fixture.componentRef.setInput('suggest', () => of([]));
    fixture.detectChanges();
    return { fixture, rows, root: fixture.nativeElement as HTMLElement };
  }

  const button = (root: HTMLElement, label: string): HTMLButtonElement =>
    Array.from(root.querySelectorAll('button')).find(
      (candidate) => candidate.textContent.trim() === label,
    ) as HTMLButtonElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [FilterRowsEditor] }).compileComponents();
  });

  it('renders one editor per row', () => {
    const { root } = setup(3);

    expect(root.querySelectorAll('sb-filter-row-editor')).toHaveLength(3);
  });

  it('emits the row actions', () => {
    const { fixture, rows, root } = setup(2);
    const added = jest.fn();
    const cleared = jest.fn();
    const removed = jest.fn();
    const changed = jest.fn();
    fixture.componentInstance.rowAdded.subscribe(added);
    fixture.componentInstance.cleared.subscribe(cleared);
    fixture.componentInstance.rowRemoved.subscribe(removed);
    fixture.componentInstance.rowChanged.subscribe(changed);

    button(root, '+ Add filter').click();
    button(root, 'Clear').click();
    button(root, 'Remove').click();
    const field = root.querySelector('.filter-row__field') as HTMLSelectElement;
    field.dispatchEvent(new Event('change'));

    expect(added).toHaveBeenCalled();
    expect(cleared).toHaveBeenCalled();
    expect(removed).toHaveBeenCalledWith(rows[0].id);
    expect(changed).toHaveBeenCalledWith(
      expect.objectContaining<Partial<RowPatch>>({ id: rows[0].id }),
    );
  });

  it('searches only when the form is valid', () => {
    const { fixture, root } = setup();
    const searched = jest.fn();
    fixture.componentInstance.searched.subscribe(searched);

    button(root, 'Search').click();

    expect(searched).toHaveBeenCalledTimes(1);
  });
});
