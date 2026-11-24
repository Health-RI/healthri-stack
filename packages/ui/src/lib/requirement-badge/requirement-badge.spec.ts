import { TestBed } from '@angular/core/testing';
import {
  type Requirement,
  RequirementBadge,
  type RequirementBadgeLabels,
} from './requirement-badge';

const LABELS: RequirementBadgeLabels = { required: 'Required', recommended: 'Recommended' };

function setup(kind: Requirement): HTMLElement {
  const fixture = TestBed.createComponent(RequirementBadge);
  fixture.componentRef.setInput('kind', kind);
  fixture.componentRef.setInput('labels', LABELS);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('RequirementBadge', () => {
  it('shows a required field as a star that a screen reader skips', () => {
    const star = setup('required').querySelector('.requirement-badge__star') as HTMLElement;
    expect(star.textContent).toBe('*');
    expect(star.getAttribute('aria-hidden')).toBe('true');
    expect(star.title).toBe('Required');
  });

  it('shows a recommended field as a pill with its word, read out', () => {
    const root = setup('recommended');
    const pill = root.querySelector('.requirement-badge__pill') as HTMLElement;
    expect(pill.textContent).toBe('Recommended');
    expect(pill.hasAttribute('aria-hidden')).toBe(false);
    expect(root.querySelector('.requirement-badge__star')).toBeNull();
  });
});
