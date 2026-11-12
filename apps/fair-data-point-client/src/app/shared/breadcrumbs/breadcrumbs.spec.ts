import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { type Breadcrumb, Breadcrumbs } from './breadcrumbs';

function render(items: Breadcrumb[]): HTMLElement {
  const fixture = TestBed.createComponent(Breadcrumbs);
  fixture.componentRef.setInput('items', items);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('Breadcrumbs', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Breadcrumbs],
      providers: [provideRouter([])],
    }).compileComponents();
  });

  it('links every step but the last, which is the current page', () => {
    const element = render([
      { label: 'Catalogue', link: ['/resources'] },
      { label: 'Dataset', link: ['/resources'], queryParams: { type: 'urn:x:Dataset' } },
      { label: 'COVID cohort' },
    ]);

    const links = Array.from(element.querySelectorAll('a'));
    expect(links.map((link) => link.textContent?.trim())).toEqual(['Catalogue', 'Dataset']);
    expect(links[1]?.getAttribute('href')).toBe('/resources?type=urn:x:Dataset');
    expect(element.querySelector('[aria-current="page"]')?.textContent).toBe('COVID cohort');
  });

  it('does not link the last step even when it has a link', () => {
    const element = render([{ label: 'Catalogue', link: ['/resources'] }]);

    expect(element.querySelector('a')).toBeNull();
  });
});
