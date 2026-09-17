import { TestBed } from '@angular/core/testing';
import { Dropdown } from './dropdown';

function setup(suggestions: readonly string[] = []) {
  const fixture = TestBed.createComponent(Dropdown);
  fixture.componentRef.setInput('value', '');
  fixture.componentRef.setInput('suggestions', suggestions);
  fixture.detectChanges();
  return fixture;
}

describe('Dropdown', () => {
  it('renders the given value and type on the underlying input', () => {
    const fixture = setup();
    fixture.componentRef.setInput('value', 'hello');
    fixture.componentRef.setInput('type', 'url');
    fixture.detectChanges();

    const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    expect(input.value).toBe('hello');
    expect(input.type).toBe('url');
  });

  it('does not show suggestions before the input is focused, even if some are available', () => {
    const fixture = setup(['Alpha', 'Beta']);
    expect(fixture.nativeElement.querySelectorAll('li').length).toBe(0);
  });

  it('emits valueChange and opens the list once focused with suggestions available', () => {
    const fixture = setup(['Alpha', 'Beta']);
    let emitted: string | undefined;
    fixture.componentInstance.valueChange.subscribe((value) => (emitted = value));

    const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    input.dispatchEvent(new Event('focus'));
    fixture.detectChanges();

    const items = Array.from(fixture.nativeElement.querySelectorAll('li')) as HTMLLIElement[];
    expect(items.map((item) => item.textContent?.trim())).toEqual(['Alpha', 'Beta']);

    input.value = 'a';
    input.dispatchEvent(new Event('input'));
    expect(emitted).toBe('a');
  });

  it('fills the value and closes the list when a suggestion is clicked', () => {
    const fixture = setup(['Alpha', 'Beta']);
    let emitted: string | undefined;
    fixture.componentInstance.valueChange.subscribe((value) => (emitted = value));

    const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    input.dispatchEvent(new Event('focus'));
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('li') as HTMLLIElement).dispatchEvent(new Event('click'));
    fixture.detectChanges();

    expect(emitted).toBe('Alpha');
    expect(fixture.nativeElement.querySelectorAll('li').length).toBe(0);
  });

  it('navigates with arrow keys and selects the highlighted suggestion on Enter', () => {
    const fixture = setup(['Alpha', 'Beta']);
    let emitted: string | undefined;
    fixture.componentInstance.valueChange.subscribe((value) => (emitted = value));

    const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    input.dispatchEvent(new Event('focus'));
    fixture.detectChanges();

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    fixture.detectChanges();
    expect(
      (fixture.nativeElement.querySelectorAll('li')[1] as HTMLLIElement).classList.contains(
        'ui-dropdown__suggestion--active',
      ),
    ).toBe(true);

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(emitted).toBe('Beta');
  });

  it('closes the list on Escape', () => {
    const fixture = setup(['Alpha']);
    const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    input.dispatchEvent(new Event('focus'));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('li').length).toBe(1);

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('li').length).toBe(0);
  });
});
