import { signal } from '@angular/core';
import type { Meta, StoryObj } from '@storybook/angular';
import type { ControlValidity } from '../control-state/control-state';
import { FieldShell, type FieldShellLabels } from '../field-shell/field-shell';
import { DurationInput, type DurationInputLabels } from './duration-input';

const LABELS: DurationInputLabels = {
  number: 'Number',
  period: 'Period',
  choosePeriod: 'Choose a period',
  units: {
    minutes: 'minutes',
    hours: 'hours',
    days: 'days',
    weeks: 'weeks',
    months: 'months',
    years: 'years',
  },
  storedAs: 'Stored as',
  notADuration: 'This is not a valid duration. Enter a number and a period to replace it.',
};
const SHELL_LABELS: FieldShellLabels = { required: 'Required', recommended: 'Recommended' };

type ValidityOption = ControlValidity | 'none';

interface DurationInputStoryArgs {
  value: string;
  disabled: boolean;
  validity: ValidityOption;
  saving: boolean;
}

const meta: Meta<DurationInputStoryArgs> = {
  title: 'DurationInput',
  argTypes: {
    value: { control: 'text' },
    validity: { control: 'inline-radio', options: ['none', 'valid', 'invalid'] },
  },
  args: { value: 'P3M', disabled: false, validity: 'none', saving: false },
  render: (args) => ({
    props: {
      ...args,
      validity: args.validity === 'none' ? null : args.validity,
      labels: LABELS,
      shellLabels: SHELL_LABELS,
    },
    moduleMetadata: { imports: [DurationInput, FieldShell] },
    template: `
      <ui-field-shell label="Temporal resolution" hint="How often the data was collected." [labels]="shellLabels">
        <ui-duration-input [value]="value" [labels]="labels" [disabled]="disabled"
          [validity]="validity" [saving]="saving" />
      </ui-field-shell>
    `,
  }),
};
export default meta;

type Story = StoryObj<DurationInputStoryArgs>;

export const Playground: Story = {};

/**
 * Every stored value the control meets: nothing, one period of each kind, a code it can only show
 * as its code (P1M15D), years and months read as months (P1Y2M), text that is no duration (kept
 * and flagged), valid, invalid, saving, disabled, and a narrow column.
 */
export const AllStates: Story = {
  render: () => ({
    props: {
      labels: LABELS,
      shellLabels: SHELL_LABELS,
      rows: [
        { name: 'Empty', value: '', validity: null, saving: false, disabled: false },
        { name: '30 minutes', value: 'PT30M', validity: 'valid', saving: false, disabled: false },
        { name: '36 hours', value: 'PT36H', validity: 'valid', saving: false, disabled: false },
        { name: '14 days', value: 'P14D', validity: 'valid', saving: false, disabled: false },
        { name: '3 months', value: 'P3M', validity: 'valid', saving: false, disabled: false },
        { name: '5 years', value: 'P5Y', validity: 'valid', saving: false, disabled: false },
        {
          name: 'Years and months',
          value: 'P1Y2M',
          validity: 'valid',
          saving: false,
          disabled: false,
        },
        {
          name: 'Not one period',
          value: 'P1M15D',
          validity: 'valid',
          saving: false,
          disabled: false,
        },
        {
          name: 'Not a duration',
          value: 'about three months',
          validity: null,
          saving: false,
          disabled: false,
        },
        { name: 'Invalid', value: 'P3M', validity: 'invalid', saving: false, disabled: false },
        { name: 'Saving', value: 'P6M', validity: 'valid', saving: true, disabled: false },
        { name: 'Disabled', value: 'P1Y', validity: null, saving: false, disabled: true },
      ],
    },
    moduleMetadata: { imports: [DurationInput, FieldShell] },
    template: `
      <div class="form-stack" style="max-width: 40rem">
        @for (row of rows; track row.name) {
          <ui-field-shell [label]="row.name" [labels]="shellLabels" [framed]="false">
            <ui-duration-input [value]="row.value" [labels]="labels" [validity]="row.validity"
              [saving]="row.saving" [disabled]="row.disabled" />
          </ui-field-shell>
        }
        <div style="max-width: 14rem">
          <ui-field-shell label="Narrow column" [labels]="shellLabels" [framed]="false">
            <ui-duration-input value="PT36H" [labels]="labels" />
          </ui-field-shell>
        </div>
      </div>
    `,
  }),
};

/**
 * Enter a number and choose a period: the code in the badge follows as you type, and the value is
 * written only once the two make a duration. Below, what the consumer receives.
 */
export const Typing: Story = {
  render: () => {
    const value = signal('P1M15D');
    const committed = signal<string[]>([]);
    return {
      props: {
        labels: LABELS,
        shellLabels: SHELL_LABELS,
        value,
        committed,
        onCommitted: (code: string) => committed.update((codes) => [...codes, code]),
      },
      moduleMetadata: { imports: [DurationInput, FieldShell] },
      template: `
        <ui-field-shell label="Temporal resolution" hint="How often the data was collected." [labels]="shellLabels">
          <ui-duration-input [(value)]="value" [labels]="labels" (committed)="onCommitted($event)" />
        </ui-field-shell>
        <dl style="display: grid; grid-template-columns: max-content 1fr; gap: 0.25rem 1rem">
          <dt>value</dt><dd style="margin: 0"><code>{{ value() || '(empty)' }}</code></dd>
          <dt>committed</dt><dd style="margin: 0"><code>{{ committed().join(', ') || '(none yet)' }}</code></dd>
        </dl>
      `,
    };
  },
};
