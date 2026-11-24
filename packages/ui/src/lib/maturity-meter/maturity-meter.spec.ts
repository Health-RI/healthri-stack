import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  type MaturityCategory,
  type MaturityCategoryCount,
  MaturityMeter,
  type MaturityMeterLabels,
} from './maturity-meter';

const LABELS: MaturityMeterLabels = {
  heading: 'Maturity',
  toggles: 'Show open fields',
  open: 'open',
  categories: { mandatory: 'Mandatory', recommended: 'Recommended', optional: 'Optional' },
};

@Component({
  imports: [MaturityMeter],
  templateUrl: './maturity-meter.spec.host.html',
})
class TestHost {
  readonly labels = LABELS;
  readonly categories = signal<readonly MaturityCategoryCount[]>([
    { category: 'optional', total: 10, open: 10 },
    { category: 'mandatory', total: 6, open: 2 },
    { category: 'recommended', total: 4, open: 1 },
  ]);
  readonly shown = signal<readonly MaturityCategory[]>([]);
}

describe('MaturityMeter', () => {
  let fixture: ComponentFixture<TestHost>;

  function meter(): HTMLElement {
    return fixture.nativeElement.querySelector('ui-maturity-meter');
  }

  function toggles(): HTMLButtonElement[] {
    return [...meter().querySelectorAll<HTMLButtonElement>('.maturity-meter__toggle')];
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();
  });

  it('shows the share of all fields that are filled, rounded down', () => {
    // 20 fields, 13 open: 7 filled is 35%.
    expect(meter().querySelector('.maturity-meter__percent')?.textContent?.trim()).toBe('35%');
  });

  it('draws one segment per category, as wide as its filled share of every field', () => {
    const segments = [...meter().querySelectorAll<HTMLElement>('[role="progressbar"]')];
    expect(segments.map((segment) => segment.getAttribute('aria-label'))).toEqual([
      'Mandatory',
      'Recommended',
      'Optional',
    ]);
    expect(segments.map((segment) => segment.getAttribute('aria-valuenow'))).toEqual([
      '20',
      '15',
      '0',
    ]);
    expect(segments[0].style.getPropertyValue('--maturity-share')).toBe('20');
  });

  it('gives each toggle its open count, said with the word for open', () => {
    expect(toggles().map((toggle) => toggle.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'Mandatory 2 open',
      'Recommended 1 open',
      'Optional 10 open',
    ]);
  });

  it('toggles a category on and off, keeping the categories in their order', () => {
    toggles()[2].click();
    toggles()[0].click();
    fixture.detectChanges();
    expect(fixture.componentInstance.shown()).toEqual(['mandatory', 'optional']);
    expect(toggles().map((toggle) => toggle.getAttribute('aria-pressed'))).toEqual([
      'true',
      'false',
      'true',
    ]);

    toggles()[0].click();
    fixture.detectChanges();
    expect(fixture.componentInstance.shown()).toEqual(['optional']);
  });

  it('leaves out a category without fields', () => {
    fixture.componentInstance.categories.set([
      { category: 'mandatory', total: 3, open: 0 },
      { category: 'recommended', total: 0, open: 0 },
    ]);
    fixture.detectChanges();
    expect(toggles()).toHaveLength(1);
    expect(meter().querySelector('.maturity-meter__percent')?.textContent?.trim()).toBe('100%');
  });

  it('shows 0% for a form without fields', () => {
    fixture.componentInstance.categories.set([]);
    fixture.detectChanges();
    expect(meter().querySelector('.maturity-meter__percent')?.textContent?.trim()).toBe('0%');
    expect(toggles()).toHaveLength(0);
  });
});
