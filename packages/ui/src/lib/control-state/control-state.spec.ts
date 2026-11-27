import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { TextField } from '../text-field/text-field';
import { ControlState, type ControlValidity } from './control-state';

@Component({
  imports: [ControlState, TextField],
  templateUrl: './control-state.spec.host.html',
})
class TestHost {
  readonly validity = signal<ControlValidity | null>(null);
  readonly saving = signal(false);
}

describe('ControlState', () => {
  let fixture: ComponentFixture<TestHost>;

  function host(): HTMLElement {
    return fixture.nativeElement.querySelector('ui-control-state');
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();
  });

  it('projects the control unchanged, still a plain labelled input', () => {
    const input = host().querySelector('input') as HTMLInputElement;
    expect(input.classList.contains('field')).toBe(true);
    expect(input.getAttribute('aria-label')).toBe('Title');
  });

  it('hides every icon from assistive technology', () => {
    const icons = Array.from(host().querySelectorAll('.control-state__icon'));
    expect(icons).toHaveLength(3);
    for (const icon of icons) {
      expect(icon.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('carries no state class while the control is unchecked', () => {
    expect(host().className).not.toMatch(/control-state--/);
  });

  it.each<[ControlValidity, string]>([
    ['valid', 'control-state--valid'],
    ['invalid', 'control-state--invalid'],
  ])('marks a %s control', (validity, modifier) => {
    fixture.componentInstance.validity.set(validity);
    fixture.detectChanges();
    expect(host().classList.contains(modifier)).toBe(true);
  });

  it('marks a save in flight on top of the validity, which it keeps', () => {
    fixture.componentInstance.validity.set('invalid');
    fixture.componentInstance.saving.set(true);
    fixture.detectChanges();
    expect(host().classList.contains('control-state--saving')).toBe(true);
    expect(host().classList.contains('control-state--invalid')).toBe(true);

    fixture.componentInstance.saving.set(false);
    fixture.detectChanges();
    expect(host().classList.contains('control-state--saving')).toBe(false);
  });
});
