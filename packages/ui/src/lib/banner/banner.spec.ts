import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Banner } from './banner';

@Component({
  imports: [Banner],
  templateUrl: './banner.spec.host.html',
})
class TestHost {}

describe('Banner', () => {
  function banners(): HTMLElement[] {
    const fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();
    return Array.from(fixture.nativeElement.querySelectorAll('ui-banner'));
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
  });

  it('is a danger alert by default and shows its projected content', () => {
    const [danger] = banners();
    expect(danger.classList.contains('banner')).toBe(true);
    expect(danger.classList.contains('banner--danger')).toBe(true);
    expect(danger.getAttribute('role')).toBe('alert');
    expect(danger.textContent?.trim()).toBe('Unable to load.');
  });

  it('is a polite status, not an alert, for the success variant', () => {
    const [, success] = banners();
    expect(success.classList.contains('banner--success')).toBe(true);
    expect(success.classList.contains('banner--danger')).toBe(false);
    expect(success.getAttribute('role')).toBe('status');
  });
});
