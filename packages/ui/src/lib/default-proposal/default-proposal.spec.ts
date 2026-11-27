import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  DefaultProposal,
  type DefaultProposalLabels,
  type DefaultProposalState,
} from './default-proposal';

const LABELS: DefaultProposalLabels = {
  tag: 'Default',
  confirm: 'Confirm',
  reset: 'Reset to default',
  dismiss: 'Dismiss',
};

const RESTRICTED = 'http://publications.europa.eu/resource/authority/access-right/RESTRICTED';

@Component({
  imports: [DefaultProposal],
  templateUrl: './default-proposal.spec.host.html',
})
class TestHost {
  readonly state = signal<DefaultProposalState>('propose');
  readonly display = signal<string | null>('Restricted');
  readonly labels = signal<DefaultProposalLabels>(LABELS);
  readonly disabled = signal(false);
  readonly dismissible = signal(false);
  accepted = 0;
  dismissed = 0;
}

describe('DefaultProposal', () => {
  let fixture: ComponentFixture<TestHost>;
  let host: TestHost;

  function query<T extends HTMLElement>(selector: string): T | null {
    return fixture.nativeElement.querySelector(selector);
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    host = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('proposes the default by its label, with the stored value as its tooltip', () => {
    const value = query('.default-proposal__value');
    expect(query('.default-proposal__tag')?.textContent?.trim()).toBe('Default');
    expect(value?.textContent?.trim()).toBe('Restricted');
    expect(value?.title).toBe(RESTRICTED);
  });

  it('shows the value itself when it has no label', () => {
    host.display.set(null);
    fixture.detectChanges();
    expect(query('.default-proposal__value')?.textContent?.trim()).toBe(RESTRICTED);
  });

  it('accepts on Confirm, which is described by what it confirms', () => {
    const confirm = query<HTMLButtonElement>('.default-proposal__confirm');
    const described = confirm?.getAttribute('aria-describedby')?.split(' ') ?? [];
    expect(described.map((id) => document.getElementById(id)?.textContent?.trim())).toEqual([
      'Default',
      'Restricted',
    ]);
    confirm?.click();
    expect(host.accepted).toBe(1);
  });

  it('offers a dismiss button only when it is dismissible', () => {
    expect(query('.default-proposal__dismiss')).toBeNull();
    host.dismissible.set(true);
    fixture.detectChanges();
    const dismiss = query<HTMLButtonElement>('.default-proposal__dismiss');
    expect(dismiss?.getAttribute('aria-label')).toBe('Dismiss');
    dismiss?.click();
    expect(host.dismissed).toBe(1);
  });

  it('shrinks to "Reset to default" once the field holds another value', () => {
    host.state.set('reset');
    fixture.detectChanges();
    expect(query('.default-proposal')).toBeNull();
    const reset = query<HTMLButtonElement>('.default-proposal__reset');
    expect(reset?.textContent?.trim()).toBe('Reset to default');
    reset?.click();
    expect(host.accepted).toBe(1);
  });

  it('shows nothing once the default is stored', () => {
    host.state.set('none');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('ui-default-proposal').textContent.trim()).toBe('');
  });

  it('shows the proposal with its buttons disabled in a read-only preview', () => {
    host.disabled.set(true);
    fixture.detectChanges();
    expect(query<HTMLButtonElement>('.default-proposal__confirm')?.disabled).toBe(true);
  });
});
