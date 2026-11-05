import type { Meta, StoryObj } from '@storybook/angular';
import { RadioGroup, type RadioOption } from './radio-group';

const YES_NO: RadioOption[] = [
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
];

const PURPOSES: RadioOption[] = [
  { value: 'research', label: 'Scientific research' },
  { value: 'policy', label: 'Policy' },
  { value: 'innovation', label: 'Innovation' },
];

interface RadioGroupStoryArgs {
  legend: string;
  value: string;
  hint: string;
  error: string;
  required: boolean;
  disabled: boolean;
}

const meta: Meta<RadioGroupStoryArgs> = {
  title: 'RadioGroup',
  args: {
    legend: 'Do you have a Data Management Plan?',
    value: '',
    hint: '',
    error: '',
    required: true,
    disabled: false,
  },
  render: (args) => ({
    props: {
      ...args,
      value: args.value || null,
      hint: args.hint || null,
      error: args.error || null,
      options: YES_NO,
    },
    moduleMetadata: { imports: [RadioGroup] },
    template: `
      <ui-radio-group
        [legend]="legend" [options]="options" [value]="value" [hint]="hint" [error]="error"
        [required]="required" [disabled]="disabled"
      />
    `,
  }),
};
export default meta;

type Story = StoryObj<RadioGroupStoryArgs>;

export const Playground: Story = {};

/** Unanswered, answered, with a hint, with an error, disabled, and a longer list of options. */
export const AllStates: Story = {
  render: () => ({
    props: { yesNo: YES_NO, purposes: PURPOSES },
    moduleMetadata: { imports: [RadioGroup] },
    template: `
      <div style="display: flex; flex-direction: column; gap: 1.5rem; max-width: 28rem">
        <ui-radio-group legend="Unanswered" [options]="yesNo" [required]="true" />
        <ui-radio-group legend="Answered" [options]="yesNo" value="yes" />
        <ui-radio-group legend="With a hint" hint="If yes, the case owner will contact you." [options]="yesNo" />
        <ui-radio-group legend="With an error" error="Pick an answer." [options]="yesNo" [required]="true" />
        <ui-radio-group legend="Disabled, answered" [options]="yesNo" value="no" [disabled]="true" />
        <ui-radio-group legend="Purpose for which the data will be used" [options]="purposes" value="policy" />
      </div>
    `,
  }),
};
