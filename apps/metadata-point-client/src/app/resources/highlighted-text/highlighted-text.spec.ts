import { TestBed } from '@angular/core/testing';
import { HighlightedText } from './highlighted-text';

function render(text: string, term: string): HTMLElement {
  const fixture = TestBed.createComponent(HighlightedText);
  fixture.componentRef.setInput('text', text);
  fixture.componentRef.setInput('term', term);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('HighlightedText', () => {
  it('marks each match and adds no whitespace around it', () => {
    const element = render('HRI-COVID19-2021', 'covid');

    expect(element.textContent).toBe('HRI-COVID19-2021');
    expect(Array.from(element.querySelectorAll('mark'), (mark) => mark.textContent)).toEqual([
      'COVID',
    ]);
  });

  it('renders text as text, never as markup', () => {
    const element = render('<b>bold</b>', 'bold');

    expect(element.querySelector('b')).toBeNull();
    expect(element.textContent).toBe('<b>bold</b>');
  });

  it('shows the whole text unmarked without a term', () => {
    const element = render('Cohort', '');

    expect(element.querySelector('mark')).toBeNull();
    expect(element.textContent).toBe('Cohort');
  });
});
