import type { Meta, StoryObj } from '@storybook/angular';
import { FormField } from '../form-field/form-field';
import { FormFieldControl } from '../form-field/form-field-control';
import { Select } from '../select/select';
import { TextField } from '../text-field/text-field';
import { InlineSubform, InlineSubformItem, type InlineSubformLabels } from './inline-subform';

const PERIOD_LABELS: InlineSubformLabels = {
  item: 'Period of time',
  add: 'Add period of time',
  remove: 'Remove period of time',
};

const CHECKSUM_LABELS: InlineSubformLabels = {
  item: 'Checksum',
  add: 'Add checksum',
  remove: 'Remove checksum',
};

interface Period {
  readonly start: string;
  readonly end: string;
}

interface Checksum {
  readonly algorithm: string;
  readonly value: string;
}

const PERIODS: readonly Period[] = [
  { start: '2015-01-01', end: '2019-12-31' },
  { start: '2021-03-01', end: '2023-06-30' },
];

const IMPORTS = [InlineSubform, InlineSubformItem, FormField, FormFieldControl, TextField, Select];

/** A period's two fields, side by side when there is room. */
const PERIOD_TEMPLATE = `
  <ng-template [uiInlineSubformItem]="periods" let-period>
    <div style="display: flex; flex-wrap: wrap; gap: 1rem">
      <ui-form-field label="Start date">
        <input uiTextField uiFormFieldControl type="date" [value]="period.start" />
      </ui-form-field>
      <ui-form-field label="End date">
        <input uiTextField uiFormFieldControl type="date" [value]="period.end" />
      </ui-form-field>
    </div>
  </ng-template>
`;

/** The story's stand-ins for what an app does with the events. */
const HELPERS = {
  withNew: (periods: readonly Period[]): Period[] => [...periods, { start: '', end: '' }],
  withoutIndex: (periods: readonly Period[], index: number): Period[] =>
    periods.filter((_, each) => each !== index),
  /** fairdata-form's rule: another value only once the last one has a field filled in. */
  lastFilled: (periods: readonly Period[]): boolean => {
    const last = periods.at(-1);
    return last === undefined || last.start !== '' || last.end !== '';
  },
  withField: (
    periods: readonly Period[],
    index: number,
    field: keyof Period,
    event: Event,
  ): Period[] =>
    periods.map((period, each) =>
      each === index ? { ...period, [field]: (event.target as HTMLInputElement).value } : period,
    ),
};

interface InlineSubformStoryArgs {
  multiple: boolean;
  canAdd: boolean;
  disabled: boolean;
  required: boolean;
  error: string;
  hint: string;
}

const meta: Meta<InlineSubformStoryArgs> = {
  title: 'InlineSubform',
  args: {
    multiple: true,
    canAdd: true,
    disabled: false,
    required: false,
    error: '',
    hint: 'The periods the data in the dataset covers.',
  },
  render: (args) => ({
    props: { ...args, labels: PERIOD_LABELS, periods: [...PERIODS], ...HELPERS },
    moduleMetadata: { imports: IMPORTS },
    template: `
      <div style="max-inline-size: 36rem">
        <ui-inline-subform
          legend="Temporal coverage"
          [labels]="labels"
          [items]="periods"
          [hint]="hint || null"
          [error]="error || null"
          [required]="required"
          [multiple]="multiple"
          [canAdd]="canAdd"
          [disabled]="disabled"
          (add)="periods = withNew(periods)"
          (remove)="periods = withoutIndex(periods, $event)"
        >
          ${PERIOD_TEMPLATE}
        </ui-inline-subform>
      </div>
    `,
  }),
};
export default meta;

type Story = StoryObj<InlineSubformStoryArgs>;

/** Add and remove periods; switch off `multiple` for a field that holds one. */
export const Playground: Story = {};

/**
 * Every state together: empty, one value, several, adding not allowed yet, read-only, an error, a
 * single checksum, and a narrow column.
 */
export const AllStates: Story = {
  render: () => ({
    props: {
      labels: PERIOD_LABELS,
      checksumLabels: CHECKSUM_LABELS,
      none: [] as Period[],
      one: [PERIODS[0]],
      periods: PERIODS,
      unfinished: [PERIODS[0], { start: '', end: '' }],
      checksum: [
        {
          algorithm: 'SHA-256',
          value: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
        },
      ] as Checksum[],
    },
    moduleMetadata: { imports: IMPORTS },
    template: `
      <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(20rem, 1fr)); gap: 2rem">
        <ui-inline-subform legend="Temporal coverage (empty)" [labels]="labels" [items]="none" [multiple]="true">
          ${PERIOD_TEMPLATE}
        </ui-inline-subform>
        <ui-inline-subform legend="Temporal coverage (one)" [labels]="labels" [items]="one" [multiple]="true">
          ${PERIOD_TEMPLATE}
        </ui-inline-subform>
        <ui-inline-subform legend="Temporal coverage (several)" [labels]="labels" [items]="periods" [multiple]="true">
          ${PERIOD_TEMPLATE}
        </ui-inline-subform>
        <ui-inline-subform
          legend="Temporal coverage (last one not filled in)"
          [labels]="labels"
          [items]="unfinished"
          [multiple]="true"
          [canAdd]="false"
        >
          ${PERIOD_TEMPLATE}
        </ui-inline-subform>
        <ui-inline-subform legend="Temporal coverage (read-only)" [labels]="labels" [items]="periods" [multiple]="true" [disabled]="true">
          ${PERIOD_TEMPLATE}
        </ui-inline-subform>
        <ui-inline-subform
          legend="Temporal coverage (error)"
          [labels]="labels"
          [items]="one"
          [required]="true"
          error="The end date lies before the start date."
        >
          ${PERIOD_TEMPLATE}
        </ui-inline-subform>
        <ui-inline-subform legend="Checksum (single)" [labels]="checksumLabels" [items]="checksum">
          <ng-template [uiInlineSubformItem]="checksum" let-sum>
            <ui-form-field label="Algorithm">
              <select uiSelect uiFormFieldControl>
                <option [selected]="sum.algorithm === 'SHA-256'">SHA-256</option>
                <option [selected]="sum.algorithm === 'SHA-512'">SHA-512</option>
                <option [selected]="sum.algorithm === 'MD5'">MD5</option>
              </select>
            </ui-form-field>
            <ui-form-field label="Checksum value">
              <input uiTextField uiFormFieldControl type="text" [value]="sum.value" />
            </ui-form-field>
          </ng-template>
        </ui-inline-subform>
        <div style="max-inline-size: 14rem">
          <ui-inline-subform legend="Temporal coverage (narrow)" [labels]="labels" [items]="periods" [multiple]="true">
            ${PERIOD_TEMPLATE}
          </ui-inline-subform>
        </div>
      </div>
    `,
  }),
};

/**
 * As fairdata-form does it: another period can be added only once the last one has a date. A new
 * period fades in and its start date takes focus; after a removal focus stays on the add button.
 */
export const AddingAndRemoving: Story = {
  render: () => ({
    props: { labels: PERIOD_LABELS, periods: [PERIODS[0]] as Period[], ...HELPERS },
    moduleMetadata: { imports: IMPORTS },
    template: `
      <div style="max-inline-size: 36rem">
        <ui-inline-subform
          legend="Temporal coverage"
          hint="Fill in a date of the last period to add another."
          [labels]="labels"
          [items]="periods"
          [multiple]="true"
          [canAdd]="lastFilled(periods)"
          (add)="periods = withNew(periods)"
          (remove)="periods = withoutIndex(periods, $event)"
        >
          <ng-template [uiInlineSubformItem]="periods" let-period let-i="index">
            <div style="display: flex; flex-wrap: wrap; gap: 1rem">
              <ui-form-field label="Start date">
                <input
                  uiTextField
                  uiFormFieldControl
                  type="date"
                  [value]="period.start"
                  (change)="periods = withField(periods, i, 'start', $event)"
                />
              </ui-form-field>
              <ui-form-field label="End date">
                <input
                  uiTextField
                  uiFormFieldControl
                  type="date"
                  [value]="period.end"
                  (change)="periods = withField(periods, i, 'end', $event)"
                />
              </ui-form-field>
            </div>
          </ng-template>
        </ui-inline-subform>
      </div>
    `,
  }),
};
