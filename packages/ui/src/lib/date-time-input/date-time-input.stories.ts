import { signal } from '@angular/core';
import type { Meta, StoryObj } from '@storybook/angular';
import type { ControlValidity } from '../control-state/control-state';
import { FieldShell, type FieldShellLabels } from '../field-shell/field-shell';
import type { DateTimeKind } from './date-time';
import { DateTimeInput, type DateTimeInputLabels } from './date-time-input';

const LABELS: DateTimeInputLabels = {
  date: 'Date',
  time: 'Time (optional)',
  notADate: 'This is not a valid date. Pick one to replace it:',
};
const SHELL_LABELS: FieldShellLabels = { required: 'Required', recommended: 'Recommended' };

type ValidityOption = ControlValidity | 'none';

interface DateTimeInputStoryArgs {
  kind: DateTimeKind;
  value: string;
  disabled: boolean;
  validity: ValidityOption;
  saving: boolean;
}

const meta: Meta<DateTimeInputStoryArgs> = {
  title: 'DateTimeInput',
  argTypes: {
    kind: { control: 'inline-radio', options: ['date', 'dateTime'] },
    value: { control: 'text' },
    validity: { control: 'inline-radio', options: ['none', 'valid', 'invalid'] },
  },
  args: {
    kind: 'dateTime',
    value: '2024-11-05T08:30:00.000Z',
    disabled: false,
    validity: 'none',
    saving: false,
  },
  render: (args) => ({
    props: {
      ...args,
      validity: args.validity === 'none' ? null : args.validity,
      labels: LABELS,
      shellLabels: SHELL_LABELS,
    },
    moduleMetadata: { imports: [DateTimeInput, FieldShell] },
    template: `
      <ui-field-shell label="Modified" hint="When the dataset last changed." [labels]="shellLabels">
        <ui-date-time-input [kind]="kind" [value]="value" [labels]="labels" [disabled]="disabled"
          [validity]="validity" [saving]="saving" />
      </ui-field-shell>
    `,
  }),
};
export default meta;

type Story = StoryObj<DateTimeInputStoryArgs>;

export const Playground: Story = {};

/** Both kinds empty, filled, flagged, valid, invalid, saving, disabled, and in a narrow column. */
export const AllStates: Story = {
  render: () => ({
    props: {
      labels: LABELS,
      shellLabels: SHELL_LABELS,
      rows: [
        {
          name: 'Date, empty',
          kind: 'date',
          value: '',
          validity: null,
          saving: false,
          disabled: false,
        },
        {
          name: 'Date',
          kind: 'date',
          value: '2024-03-01',
          validity: 'valid',
          saving: false,
          disabled: false,
        },
        {
          name: 'Date, not a date',
          kind: 'date',
          value: 'March 2024',
          validity: null,
          saving: false,
          disabled: false,
        },
        {
          name: 'Date-time, empty',
          kind: 'dateTime',
          value: '',
          validity: null,
          saving: false,
          disabled: false,
        },
        {
          name: 'Date-time, midnight',
          kind: 'dateTime',
          value: '2024-03-01T00:00:00Z',
          validity: 'valid',
          saving: false,
          disabled: false,
        },
        {
          name: 'Date-time',
          kind: 'dateTime',
          value: '2024-11-05T08:30:00.000Z',
          validity: 'valid',
          saving: false,
          disabled: false,
        },
        {
          name: 'Date-time, not a date',
          kind: 'dateTime',
          value: 'last autumn',
          validity: null,
          saving: false,
          disabled: false,
        },
        {
          name: 'Invalid',
          kind: 'dateTime',
          value: '2031-01-01T12:00:00Z',
          validity: 'invalid',
          saving: false,
          disabled: false,
        },
        {
          name: 'Saving',
          kind: 'dateTime',
          value: '2024-11-05T08:30:00.000Z',
          validity: 'valid',
          saving: true,
          disabled: false,
        },
        {
          name: 'Disabled',
          kind: 'dateTime',
          value: '2024-11-05T08:30:00.000Z',
          validity: null,
          saving: false,
          disabled: true,
        },
      ],
    },
    moduleMetadata: { imports: [DateTimeInput, FieldShell] },
    template: `
      <div class="form-stack" style="max-width: 40rem">
        @for (row of rows; track row.name) {
          <ui-field-shell [label]="row.name" [labels]="shellLabels" [framed]="false">
            <ui-date-time-input [kind]="row.kind" [value]="row.value" [labels]="labels"
              [validity]="row.validity" [saving]="row.saving" [disabled]="row.disabled" />
          </ui-field-shell>
        }
        <div style="max-width: 14rem">
          <ui-field-shell label="Narrow column" [labels]="shellLabels" [framed]="false">
            <ui-date-time-input value="2024-11-05T08:30:00.000Z" [labels]="labels" />
          </ui-field-shell>
        </div>
      </div>
    `,
  }),
};

/**
 * Pick a date and, if you like, a time: the inputs speak your own time zone, the value is the UTC
 * moment the server stores. A time without a date writes nothing; an empty time is midnight.
 */
export const Picking: Story = {
  render: () => {
    const value = signal('');
    const committed = signal<string[]>([]);
    return {
      props: {
        labels: LABELS,
        shellLabels: SHELL_LABELS,
        value,
        committed,
        onCommitted: (stored: string) => committed.update((values) => [...values, stored]),
      },
      moduleMetadata: { imports: [DateTimeInput, FieldShell] },
      template: `
        <ui-field-shell label="Modified" hint="When the dataset last changed." [labels]="shellLabels">
          <ui-date-time-input [(value)]="value" [labels]="labels" (committed)="onCommitted($event)" />
        </ui-field-shell>
        <dl style="display: grid; grid-template-columns: max-content 1fr; gap: 0.25rem 1rem">
          <dt>value</dt><dd style="margin: 0"><code>{{ value() || '(empty)' }}</code></dd>
          <dt>committed</dt><dd style="margin: 0"><code>{{ committed().join(', ') || '(none yet)' }}</code></dd>
        </dl>
      `,
    };
  },
};
