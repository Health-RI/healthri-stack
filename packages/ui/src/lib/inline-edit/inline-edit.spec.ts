import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { InlineEdit, type InlineEditLabels } from './inline-edit';

const LABELS: InlineEditLabels = {
  edit: 'Edit name',
  control: 'Name',
  placeholder: 'Add a name',
};

@Component({
  imports: [InlineEdit],
  templateUrl: './inline-edit.spec.host.html',
})
class TestHost {
  readonly value = signal('Heart failure cohort');
  readonly multiline = signal(false);
  readonly required = signal(true);
  readonly disabled = signal(false);
  readonly labels = LABELS;
}

describe('InlineEdit', () => {
  let fixture: ComponentFixture<TestHost>;
  let host: TestHost;

  function render(): void {
    fixture.detectChanges();
  }

  function display(): HTMLButtonElement | null {
    return fixture.nativeElement.querySelector('.inline-edit__display');
  }

  function control(): HTMLInputElement | HTMLTextAreaElement | null {
    return fixture.nativeElement.querySelector('.inline-edit__control');
  }

  function open(): HTMLInputElement | HTMLTextAreaElement {
    display()?.click();
    render();
    return control() as HTMLInputElement | HTMLTextAreaElement;
  }

  function press(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    control()?.dispatchEvent(event);
    render();
    return event;
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    host = fixture.componentInstance;
    render();
  });

  it('reads as the value, as a button that says it edits', () => {
    expect(control()).toBeNull();
    expect(display()?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Heart failure cohort Edit name',
    );
  });

  it('opens the field on click, focused, with the text selected', () => {
    const field = open();
    expect(display()).toBeNull();
    expect(field.value).toBe('Heart failure cohort');
    expect(field.getAttribute('aria-label')).toBe('Name');
    expect(document.activeElement).toBe(field);
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe('Heart failure cohort'.length);
  });

  it('commits on Enter and returns focus to the text', () => {
    const field = open();
    field.value = 'Heart failure registry';
    press('Enter');
    expect(host.value()).toBe('Heart failure registry');
    expect(control()).toBeNull();
    expect(document.activeElement).toBe(display());
  });

  it('commits on leaving the field, without taking focus back', () => {
    const field = open();
    field.value = 'Heart failure registry';
    const outside = fixture.nativeElement.querySelector('.outside') as HTMLButtonElement;
    outside.focus();
    render();
    expect(host.value()).toBe('Heart failure registry');
    expect(control()).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  it('cancels on Escape, keeping the value', () => {
    const field = open();
    field.value = 'Something else';
    press('Escape');
    expect(host.value()).toBe('Heart failure cohort');
    expect(control()).toBeNull();
    expect(document.activeElement).toBe(display());
  });

  it('stays open and marks the field invalid on Enter with a required value left empty', () => {
    const field = open();
    field.value = '';
    press('Enter');
    expect(host.value()).toBe('Heart failure cohort');
    expect(control()).not.toBeNull();
    expect(control()?.getAttribute('aria-invalid')).toBe('true');

    field.value = 'Registry';
    field.dispatchEvent(new Event('input'));
    render();
    expect(control()?.getAttribute('aria-invalid')).toBeNull();
  });

  it('treats blank text as empty for a required value, and trims what it keeps', () => {
    const field = open();
    field.value = '   ';
    press('Enter');
    expect(host.value()).toBe('Heart failure cohort');
    expect(control()?.getAttribute('aria-invalid')).toBe('true');

    field.value = '  Heart failure registry  ';
    press('Enter');
    expect(host.value()).toBe('Heart failure registry');
  });

  it('reverts, rather than staying open, when focus leaves an invalid value', () => {
    const field = open();
    field.value = '';
    (fixture.nativeElement.querySelector('.outside') as HTMLButtonElement).focus();
    render();
    expect(host.value()).toBe('Heart failure cohort');
    expect(control()).toBeNull();
  });

  it('ignores the Enter that confirms an input-method composition', () => {
    const field = open();
    field.value = 'ハート';
    press('Enter', { isComposing: true });
    expect(control()).not.toBeNull();
    expect(host.value()).toBe('Heart failure cohort');
  });

  it('shows its placeholder for an empty value', () => {
    host.value.set('');
    render();
    expect(fixture.nativeElement.querySelector('.inline-edit__placeholder')?.textContent).toBe(
      'Add a name',
    );
  });

  it('takes Shift+Enter as a new line in a multi-line field, and Enter as commit', () => {
    host.multiline.set(true);
    render();
    const field = open();
    expect(field.tagName).toBe('TEXTAREA');
    expect(press('Enter', { shiftKey: true }).defaultPrevented).toBe(false);
    expect(control()).not.toBeNull();
    field.value = 'A cohort.\nFollowed for ten years.';
    press('Enter');
    expect(host.value()).toBe('A cohort.\nFollowed for ten years.');
  });

  it('shows plain text that does not open when disabled', () => {
    host.disabled.set(true);
    render();
    expect(display()).toBeNull();
    expect(fixture.nativeElement.querySelector('.inline-edit__value')?.textContent).toBe(
      'Heart failure cohort',
    );
  });
});
