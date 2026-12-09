import { TestBed } from '@angular/core/testing';
import { TargetClassPills, shortTargetClassLabel } from './target-class-pills';

describe('shortTargetClassLabel', () => {
  it('joins the last path segment and the fragment', () => {
    expect(shortTargetClassLabel('http://data.europa.eu/eli/ontology#LegalResource')).toBe(
      'ontology#LegalResource',
    );
    expect(shortTargetClassLabel('http://www.w3.org/ns/dcat#Dataset')).toBe('dcat#Dataset');
    expect(shortTargetClassLabel('urn:e2e:Thing')).toBe('Thing');
  });

  it('falls back to the bare local name when there is no fragment', () => {
    expect(shortTargetClassLabel('http://xmlns.com/foaf/0.1/Agent')).toBe('Agent');
  });
});

describe('TargetClassPills', () => {
  it('shows every pill with its full IRI as the hover title when under the visible count', async () => {
    const fixture = TestBed.createComponent(TargetClassPills);
    fixture.componentRef.setInput('targetClasses', [
      'http://www.w3.org/ns/dcat#Dataset',
      'http://www.w3.org/ns/dcat#Catalog',
    ]);
    fixture.detectChanges();

    const pills = fixture.nativeElement.querySelectorAll('.target-class-pills__pill');
    expect(pills.length).toBe(2);
    expect(pills[0].textContent.trim()).toBe('dcat#Dataset');
    expect(pills[0].title).toBe('http://www.w3.org/ns/dcat#Dataset');
    expect(fixture.nativeElement.querySelector('.target-class-pills__toggle')).toBeNull();
  });

  it('truncates past the visible count and expands on toggle', async () => {
    const fixture = TestBed.createComponent(TargetClassPills);
    fixture.componentRef.setInput('targetClasses', ['a#A', 'b#B', 'c#C']);
    fixture.componentRef.setInput('visibleCount', 2);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.target-class-pills__pill').length).toBe(2);
    const toggle: HTMLButtonElement = fixture.nativeElement.querySelector(
      '.target-class-pills__toggle',
    );
    expect(toggle.textContent.trim()).toBe('+1 more');

    toggle.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.target-class-pills__pill').length).toBe(3);
    expect(toggle.textContent.trim()).toBe('Show fewer');
  });
});
