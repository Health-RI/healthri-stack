import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  FieldSaveStatus,
  type FieldSaveStatusLabels,
} from '../field-save-status/field-save-status';
import { FormFieldControl } from '../form-field/form-field-control';
import { TextField } from '../text-field/text-field';
import { FieldShell, type FieldShellLabels } from './field-shell';

const LABELS: FieldShellLabels = { required: 'Required', recommended: 'Recommended' };
const SAVE_LABELS: FieldSaveStatusLabels = {
  saved: 'Saved',
  notSaved: 'Not saved',
  retry: 'Retry',
  save: 'Save',
};

@Component({
  imports: [FieldShell, FormFieldControl, TextField, FieldSaveStatus],
  templateUrl: './field-shell.spec.host.html',
})
class TestHost {
  readonly hint = signal<string | null>(null);
  readonly help = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly required = signal(false);
  readonly recommended = signal(false);
  readonly group = signal(false);
  readonly framed = signal(true);
  readonly labels = LABELS;
  readonly saveLabels = SAVE_LABELS;
}

describe('FieldShell', () => {
  let fixture: ComponentFixture<TestHost>;

  function root(): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }
  function shell(): HTMLElement {
    return root().querySelector('ui-field-shell') as HTMLElement;
  }
  function input(): HTMLInputElement {
    return root().querySelector('input') as HTMLInputElement;
  }
  function set(change: (host: TestHost) => void): void {
    change(fixture.componentInstance);
    fixture.detectChanges();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();
  });

  it('wires its label to the control through uiFormFieldControl, as FormField does', () => {
    const label = root().querySelector('label') as HTMLLabelElement;
    expect(input().id).not.toBe('');
    expect(label.htmlFor).toBe(input().id);
    expect(label.id).not.toBe('');
    expect(input().hasAttribute('aria-describedby')).toBe(false);
  });

  it('puts the save status beside the label, outside it, so it never joins the name', () => {
    const head = root().querySelector('.field-shell__head') as HTMLElement;
    const status = head.querySelector('ui-field-save-status') as HTMLElement;
    expect(status).not.toBeNull();
    expect(root().querySelector('label')?.contains(status)).toBe(false);
  });

  it('marks a required field with a star and aria-required, a recommended one with a pill', () => {
    set((host) => {
      host.required.set(true);
      host.recommended.set(true);
    });
    const label = root().querySelector('label') as HTMLLabelElement;
    expect(label.querySelector('.requirement-badge__star')).not.toBeNull();
    expect(label.querySelector('.requirement-badge__pill')?.textContent).toBe('Recommended');
    expect(input().getAttribute('aria-required')).toBe('true');
  });

  it('describes the control by its description, help and error, in that order', () => {
    set((host) => {
      host.hint.set('The name of the dataset.');
      host.help.set('Use the name as published.');
      host.error.set('This field is required.');
    });
    const [hint, help] = Array.from(root().querySelectorAll('.field-hint')) as HTMLElement[];
    const error = root().querySelector('.field-error') as HTMLElement;
    expect(help.classList.contains('field-shell__help')).toBe(true);
    // The description comes before the control, the help after it.
    expect(hint.compareDocumentPosition(input()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(help.compareDocumentPosition(input()) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(input().getAttribute('aria-describedby')).toBe(`${hint.id} ${help.id} ${error.id}`);
    expect(input().getAttribute('aria-invalid')).toBe('true');
    expect(error.getAttribute('role')).toBe('alert');
  });

  it('rings an invalid field and frames it unless asked not to', () => {
    expect(shell().classList.contains('field-shell--framed')).toBe(true);
    expect(shell().classList.contains('field-shell--invalid')).toBe(false);
    set((host) => {
      host.error.set('Wrong');
      host.framed.set(false);
    });
    expect(shell().classList.contains('field-shell--invalid')).toBe(true);
    expect(shell().classList.contains('field-shell--framed')).toBe(false);
  });

  it('renders a group label as plain text with an id, pointing at no control', () => {
    set((host) => host.group.set(true));
    expect(root().querySelector('label')).toBeNull();
    const label = root().querySelector('span.field-label') as HTMLElement;
    expect(label.id).not.toBe('');
    expect(label.textContent).toContain('Title');
  });
});
