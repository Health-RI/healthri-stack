import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TextField } from './text-field';

@Component({
  imports: [TextField],
  templateUrl: './text-field.spec.host.html',
})
class TestHost {}

describe('TextField', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
  });

  it('applies .field to a native input', () => {
    const fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();

    const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    expect(input.classList.contains('field')).toBe(true);
    // The directive doesn't touch anything else about the element - it's still a plain input.
    expect(input.getAttribute('aria-label')).toBe('Name');
  });

  it('applies .field to a native textarea', () => {
    const fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();

    const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.classList.contains('field')).toBe(true);
  });
});
