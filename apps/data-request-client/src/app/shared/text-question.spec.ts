import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { TextQuestion } from './text-question';

function setup(inputs: Record<string, unknown> = {}) {
  TestBed.configureTestingModule({ providers: [provideHttpClient()] });
  const fixture = TestBed.createComponent(TextQuestion);
  fixture.componentRef.setInput('label', 'Title');
  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }
  fixture.detectChanges();
  const emitted: (string | null)[] = [];
  fixture.componentInstance.valueChange.subscribe((value) => emitted.push(value));
  return { fixture, emitted, root: fixture.nativeElement as HTMLElement };
}

describe('TextQuestion', () => {
  it('shows its label for a single-line control holding the value', () => {
    const { root } = setup({ value: 'Hello' });
    const input = root.querySelector('input') as HTMLInputElement;
    expect(root.querySelector('label')?.textContent).toContain('Title');
    expect(root.querySelector('label')?.getAttribute('for')).toBe(input.id);
    expect(input.value).toBe('Hello');
    expect(input.type).toBe('text');
  });

  it('shows no text for no answer', () => {
    expect((setup().root.querySelector('input') as HTMLInputElement).value).toBe('');
  });

  it('uses the given input type', () => {
    expect((setup({ type: 'email' }).root.querySelector('input') as HTMLInputElement).type).toBe(
      'email',
    );
  });

  it('switches to a textarea for a multi-line answer', () => {
    const { root } = setup({ multiline: true });
    expect(root.querySelector('textarea')).not.toBeNull();
    expect(root.querySelector('input')).toBeNull();
  });

  it('emits what is typed, and null once it is emptied', () => {
    const { root, emitted } = setup();
    const input = root.querySelector('input') as HTMLInputElement;
    input.value = 'abc';
    input.dispatchEvent(new Event('input'));
    input.value = '';
    input.dispatchEvent(new Event('input'));
    expect(emitted).toEqual(['abc', null]);
  });

  it('shows the hint and the error, and flags the control', () => {
    const { root } = setup({ hint: 'A hint', error: 'Wrong' });
    expect(root.querySelector('.field-hint')?.textContent).toBe('A hint');
    expect(root.querySelector('.field-error')?.textContent).toBe('Wrong');
    expect(root.querySelector('input')?.getAttribute('aria-invalid')).toBe('true');
  });
});
