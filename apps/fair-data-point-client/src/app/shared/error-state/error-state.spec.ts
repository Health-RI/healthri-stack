import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ErrorState } from './error-state';

describe('ErrorState', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
  });

  function create(inputs: Record<string, unknown>) {
    const fixture = TestBed.createComponent(ErrorState);
    for (const [name, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(name, value);
    }
    fixture.detectChanges();
    return fixture;
  }

  it('says what happened under a heading and links out', () => {
    const fixture = create({ heading: 'Resource not found', message: 'It may have been removed.' });
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('h1')?.textContent).toBe('Resource not found');
    expect(element.textContent).toContain('It may have been removed.');
    expect(element.querySelector('a')?.getAttribute('href')).toBe('/resources');
    expect(element.textContent).not.toContain('Try again');
  });

  it('offers to try again only when asked, and says so to its parent', () => {
    const fixture = create({ heading: 'Something went wrong', message: 'x', canRetry: true });
    const retried = jest.fn();
    fixture.componentInstance.retry.subscribe(retried);

    (fixture.nativeElement as HTMLElement).querySelector('button')?.click();

    expect(retried).toHaveBeenCalledTimes(1);
  });
});
