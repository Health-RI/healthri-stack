import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Select } from './select';

@Component({
  imports: [Select],
  templateUrl: './select.spec.host.html',
})
class TestHost {}

describe('Select', () => {
  it('applies .field and .field-select to a native select, leaving its options untouched', () => {
    TestBed.configureTestingModule({ imports: [TestHost] });
    const fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();

    const select = fixture.nativeElement.querySelector('select') as HTMLSelectElement;
    expect(select.classList.contains('field')).toBe(true);
    expect(select.classList.contains('field-select')).toBe(true);
    expect(select.options.length).toBe(2);
  });
});
