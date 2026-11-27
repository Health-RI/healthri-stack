import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { RemoveInvalid, type RemoveInvalidLabels } from './remove-invalid';

const LABELS: RemoveInvalidLabels = {
  remove: (count) => (count === 1 ? 'Remove 1 invalid item' : `Remove ${count} invalid items`),
};

@Component({
  imports: [RemoveInvalid],
  templateUrl: './remove-invalid.spec.host.html',
})
class TestHost {
  readonly count = signal(0);
  readonly disabled = signal(false);
  readonly labels = LABELS;
  removed = 0;
}

describe('RemoveInvalid', () => {
  let fixture: ComponentFixture<TestHost>;

  function button(): HTMLButtonElement | null {
    return fixture.nativeElement.querySelector('button');
  }

  function show(count: number, disabled = false): void {
    fixture.componentInstance.count.set(count);
    fixture.componentInstance.disabled.set(disabled);
    fixture.detectChanges();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();
  });

  it('shows nothing for no flagged value or one, which goes with its own remove button', () => {
    expect(button()).toBeNull();
    show(1);
    expect(button()).toBeNull();
  });

  it('offers to remove several flagged values at once, in the words it is given', () => {
    show(3);
    expect(button()?.textContent?.trim()).toBe('Remove 3 invalid items');
    button()?.click();
    expect(fixture.componentInstance.removed).toBe(1);
  });

  it('shows nothing in a read-only form', () => {
    show(3, true);
    expect(button()).toBeNull();
  });
});
