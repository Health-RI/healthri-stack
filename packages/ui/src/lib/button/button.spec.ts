import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Button } from './button';

@Component({
  imports: [Button],
  templateUrl: './button.spec.host.html',
})
class TestHost {}

describe('Button', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
  });

  it('applies .btn and .btn--primary by default', () => {
    const fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();

    const button = fixture.nativeElement.querySelectorAll('button')[0] as HTMLButtonElement;
    expect(button.classList.contains('btn')).toBe(true);
    expect(button.classList.contains('btn--primary')).toBe(true);
    expect(button.classList.contains('btn--outline')).toBe(false);
  });

  it('applies .btn--outline instead when variant is outline', () => {
    const fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();

    const button = fixture.nativeElement.querySelectorAll('button')[1] as HTMLButtonElement;
    expect(button.classList.contains('btn--outline')).toBe(true);
    expect(button.classList.contains('btn--primary')).toBe(false);
  });

  it('applies the same classes to an anchor', () => {
    const fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();

    const anchor = fixture.nativeElement.querySelector('a') as HTMLAnchorElement;
    expect(anchor.classList.contains('btn')).toBe(true);
    expect(anchor.classList.contains('btn--primary')).toBe(true);
  });
});
