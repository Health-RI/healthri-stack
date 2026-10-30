import type { Meta, StoryObj } from '@storybook/angular';
import { Stepper, type StepperStep, type StepState } from './stepper';

const STATE_LABELS: Record<StepState, string> = {
  current: 'current step',
  complete: 'completed',
  incomplete: 'not started',
  error: 'has errors',
};

const LABELS = ['Requestor', 'Project and dataset', 'Approvals and statements', 'Confirmation'];

function steps(states: StepState[], lastReachable = states.length): StepperStep[] {
  return states.map((state, index) => ({
    id: `step-${index}`,
    label: LABELS.at(index) ?? '',
    state,
    reachable: index < lastReachable,
  }));
}

const meta: Meta = {
  title: 'Stepper',
  render: (args) => ({
    props: { ...args, stateLabels: STATE_LABELS },
    moduleMetadata: { imports: [Stepper] },
    template: `<ui-stepper ariaLabel="Request progress" [steps]="steps" [stateLabels]="stateLabels" />`,
  }),
  args: {
    steps: steps(['complete', 'current', 'incomplete', 'incomplete'], 2),
  },
};
export default meta;

type Story = StoryObj;

export const Playground: Story = {};

/** Every state at once, a form in progress with a problem in an earlier step, and the first step. */
export const AllStates: Story = {
  render: () => ({
    props: {
      stateLabels: STATE_LABELS,
      everyState: steps(['complete', 'current', 'error', 'incomplete']),
      first: steps(['current', 'incomplete', 'incomplete', 'incomplete'], 1),
      allDone: steps(['complete', 'complete', 'complete', 'current']),
    },
    moduleMetadata: { imports: [Stepper] },
    template: `
      <div style="display: flex; flex-direction: column; gap: 1.5rem">
        <ui-stepper ariaLabel="Every state" [steps]="everyState" [stateLabels]="stateLabels" />
        <ui-stepper ariaLabel="First step, the others locked" [steps]="first" [stateLabels]="stateLabels" />
        <ui-stepper ariaLabel="Last step" [steps]="allDone" [stateLabels]="stateLabels" />
      </div>
    `,
  }),
};
