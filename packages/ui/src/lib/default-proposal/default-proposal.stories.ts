import type { Meta, StoryObj } from '@storybook/angular';
import {
  DefaultProposal,
  type DefaultProposalLabels,
  type DefaultProposalState,
} from './default-proposal';
import { Select } from '../select/select';

const STATES: DefaultProposalState[] = ['propose', 'reset', 'none'];

const LABELS: DefaultProposalLabels = {
  tag: 'Default',
  confirm: 'Confirm',
  reset: 'Reset to default',
};

const ANNUAL = 'http://publications.europa.eu/resource/authority/frequency/ANNUAL';

interface DefaultProposalStoryArgs {
  state: DefaultProposalState;
  display: string | null;
  dismissible: boolean;
  disabled: boolean;
}

const meta: Meta<DefaultProposalStoryArgs> = {
  title: 'DefaultProposal',
  argTypes: {
    state: { control: 'inline-radio', options: STATES },
  },
  args: { state: 'propose', display: 'Annual', dismissible: false, disabled: false },
  render: (args) => ({
    props: {
      ...args,
      value: ANNUAL,
      labels: args.dismissible ? { ...LABELS, dismiss: 'Dismiss' } : LABELS,
    },
    moduleMetadata: { imports: [DefaultProposal] },
    template: `
      <div style="max-inline-size: 40rem">
        <ui-default-proposal
          [value]="value"
          [display]="display"
          [state]="state"
          [labels]="labels"
          [disabled]="disabled"
        />
      </div>
    `,
  }),
};
export default meta;

type Story = StoryObj<DefaultProposalStoryArgs>;

export const Playground: Story = {};

/**
 * Every state: proposed with a label, proposed as a bare IRI (it breaks anywhere rather than
 * overflow), with a dismiss button, the reset link, read-only, narrow, and stored (nothing).
 */
export const AllStates: Story = {
  render: () => ({
    props: { value: ANNUAL, labels: LABELS, dismissLabels: { ...LABELS, dismiss: 'Dismiss' } },
    moduleMetadata: { imports: [DefaultProposal] },
    template: `
      <dl style="display: grid; grid-template-columns: max-content minmax(0, 40rem); gap: 1rem; align-items: start">
        <dt>propose</dt>
        <dd style="margin: 0"><ui-default-proposal [value]="value" display="Annual" state="propose" [labels]="labels" /></dd>
        <dt>propose, no label</dt>
        <dd style="margin: 0"><ui-default-proposal [value]="value" state="propose" [labels]="labels" /></dd>
        <dt>dismissible</dt>
        <dd style="margin: 0"><ui-default-proposal [value]="value" display="Annual" state="propose" [labels]="dismissLabels" /></dd>
        <dt>reset</dt>
        <dd style="margin: 0"><ui-default-proposal [value]="value" display="Annual" state="reset" [labels]="labels" /></dd>
        <dt>read-only</dt>
        <dd style="margin: 0"><ui-default-proposal [value]="value" display="Annual" state="propose" [labels]="labels" [disabled]="true" /></dd>
        <dt>narrow</dt>
        <dd style="margin: 0; max-inline-size: 16rem"><ui-default-proposal [value]="value" state="propose" [labels]="labels" /></dd>
        <dt>none</dt>
        <dd style="margin: 0"><ui-default-proposal [value]="value" state="none" [labels]="labels" /></dd>
      </dl>
    `,
  }),
};

/**
 * Below a field, as the form shows it: Confirm stores the default, clearing the field brings the
 * proposal back, another value turns it into "Reset to default".
 */
export const AcceptingTheDefault: Story = {
  render: () => ({
    props: {
      value: ANNUAL,
      labels: LABELS,
      stored: '',
      stateOf: (stored: string): DefaultProposalState =>
        stored === '' ? 'propose' : stored === 'Annual' ? 'none' : 'reset',
    },
    moduleMetadata: { imports: [DefaultProposal, Select] },
    template: `
      <div style="max-inline-size: 40rem">
        <label class="field-label" for="frequency">Frequency</label>
        <select #frequency uiSelect id="frequency" style="display: block; margin-block-start: 0.25rem" [value]="stored" (change)="stored = frequency.value">
          <option value="">(none)</option>
          <option>Annual</option>
          <option>Monthly</option>
          <option>Irregular</option>
        </select>
        <ui-default-proposal [value]="value" display="Annual" [state]="stateOf(stored)" [labels]="labels" (accept)="stored = 'Annual'" />
      </div>
    `,
  }),
};
