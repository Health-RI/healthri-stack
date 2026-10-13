import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { SearchSummary } from './search-summary';

describe('SearchSummary', () => {
  let fixture: ComponentFixture<SearchSummary>;

  function render(count: number, canClear: boolean): HTMLElement {
    fixture = TestBed.createComponent(SearchSummary);
    fixture.componentRef.setInput('count', count);
    fixture.componentRef.setInput('noun', { one: 'resource', other: 'resources' });
    fixture.componentRef.setInput('canClear', canClear);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [SearchSummary] }).compileComponents();
  });

  it('counts what was found', () => {
    expect(render(1, false).textContent).toContain('1 resource');
    expect(render(667, false).textContent).toContain('667 resources');
  });

  it('offers to clear every filter only when there is one', () => {
    expect(render(3, false).querySelector('button')).toBeNull();

    const element = render(3, true);
    let cleared = 0;
    fixture.componentInstance.cleared.subscribe(() => (cleared += 1));
    element.querySelector('button')?.click();

    expect(cleared).toBe(1);
  });
});
