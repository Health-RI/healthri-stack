import { TestBed } from '@angular/core/testing';
import { Stepper, type StepperStep, type StepState } from './stepper';

const STATE_LABELS: Record<StepState, string> = {
  current: 'current step',
  complete: 'completed',
  incomplete: 'not started',
  error: 'has errors',
};

const STEPS: readonly StepperStep[] = [
  { id: 'requestor', label: 'Requestor', state: 'complete', reachable: true },
  { id: 'project', label: 'Project', state: 'current', reachable: true },
  { id: 'approvals', label: 'Approvals', state: 'error', reachable: true },
  { id: 'confirmation', label: 'Confirmation', state: 'incomplete', reachable: false },
];

function setup(steps: readonly StepperStep[] = STEPS) {
  const fixture = TestBed.createComponent(Stepper);
  fixture.componentRef.setInput('ariaLabel', 'Request progress');
  fixture.componentRef.setInput('steps', steps);
  fixture.componentRef.setInput('stateLabels', STATE_LABELS);
  fixture.detectChanges();
  const buttons = Array.from(
    fixture.nativeElement.querySelectorAll('button'),
  ) as HTMLButtonElement[];
  return { fixture, buttons };
}

describe('Stepper', () => {
  it('is a labelled navigation landmark holding an ordered list', () => {
    const { fixture } = setup();
    const nav = fixture.nativeElement.querySelector('nav') as HTMLElement;
    expect(nav.getAttribute('aria-label')).toBe('Request progress');
    expect(nav.querySelector('ol')).not.toBeNull();
  });

  it('renders each step as a numbered button, in order', () => {
    const { buttons } = setup();
    expect(
      buttons.map((button) => button.querySelector('.ui-stepper__number')?.textContent),
    ).toEqual(['1', '2', '3', '4']);
    expect(buttons.map((button) => button.textContent)).toEqual([
      expect.stringContaining('Requestor'),
      expect.stringContaining('Project'),
      expect.stringContaining('Approvals'),
      expect.stringContaining('Confirmation'),
    ]);
  });

  it('marks only the current step with aria-current="step"', () => {
    const { buttons } = setup();
    expect(buttons.map((button) => button.getAttribute('aria-current'))).toEqual([
      null,
      'step',
      null,
      null,
    ]);
  });

  it('styles each step by its state', () => {
    const { buttons } = setup();
    expect(buttons.map((button) => button.className)).toEqual([
      expect.stringContaining('ui-stepper__step--complete'),
      expect.stringContaining('ui-stepper__step--current'),
      expect.stringContaining('ui-stepper__step--error'),
      expect.stringContaining('ui-stepper__step--incomplete'),
    ]);
  });

  it('announces each state as text, not just by color', () => {
    const { buttons } = setup();
    const announced = buttons.map(
      (button) => button.querySelector('.visually-hidden')?.textContent,
    );
    expect(announced).toEqual(['(completed)', '(current step)', '(has errors)', '(not started)']);
  });

  it('disables a step that is not reachable', () => {
    const { buttons } = setup();
    expect(buttons.map((button) => button.disabled)).toEqual([false, false, false, true]);
  });

  it('emits the id of the step that is clicked', () => {
    const { fixture, buttons } = setup();
    const emitted: string[] = [];
    fixture.componentInstance.stepSelected.subscribe((id) => emitted.push(id));

    buttons[0].click();
    buttons[2].click();
    expect(emitted).toEqual(['requestor', 'approvals']);
  });
});
