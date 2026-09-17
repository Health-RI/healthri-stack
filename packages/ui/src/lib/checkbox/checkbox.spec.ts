import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Checkbox } from './checkbox';

@Component({
  imports: [Checkbox],
  templateUrl: './checkbox.spec.host.html',
})
class TestHost {}

describe('Checkbox', () => {
  it('applies .field-checkbox to a native checkbox input', () => {
    TestBed.configureTestingModule({ imports: [TestHost] });
    const fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();

    const checkbox = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    expect(checkbox.classList.contains('field-checkbox')).toBe(true);
  });
});
