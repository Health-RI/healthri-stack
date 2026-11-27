import type { Meta, StoryObj } from '@storybook/angular';
import { FormField } from '../form-field/form-field';
import { FormFieldControl } from '../form-field/form-field-control';
import { TextField } from '../text-field/text-field';
import {
  FieldSaveStatus,
  type FieldSaveState,
  type FieldSaveStatusLabels,
} from './field-save-status';

const STATES: FieldSaveState[] = ['idle', 'saved', 'error', 'unsaved'];

const LABELS: FieldSaveStatusLabels = {
  saved: 'Saved',
  notSaved: 'Not saved',
  retry: 'Retry',
  save: 'Save',
};

interface FieldSaveStatusStoryArgs {
  state: FieldSaveState;
}

const meta: Meta<FieldSaveStatusStoryArgs> = {
  title: 'FieldSaveStatus',
  argTypes: {
    state: { control: 'inline-radio', options: STATES },
  },
  args: { state: 'saved' },
  render: (args) => ({
    props: { ...args, labels: LABELS },
    moduleMetadata: { imports: [FieldSaveStatus] },
    template: `<ui-field-save-status [state]="state" [labels]="labels" />`,
  }),
};
export default meta;

type Story = StoryObj<FieldSaveStatusStoryArgs>;

export const Playground: Story = {};

/** Every state side by side. "Saved" fades out after a few seconds; reload the story to see it again. */
export const AllStates: Story = {
  render: () => ({
    props: { states: STATES, labels: LABELS },
    moduleMetadata: { imports: [FieldSaveStatus] },
    template: `
      <dl style="display: grid; grid-template-columns: max-content 1fr; gap: 0.5rem 1rem">
        @for (state of states; track state) {
          <dt>{{ state }}</dt>
          <dd style="margin: 0"><ui-field-save-status [state]="state" [labels]="labels" /></dd>
        }
      </dl>
    `,
  }),
};

/**
 * Beside a field, as a form shows it. Save twice quickly to see the bounce of a second save while
 * "Saved" still shows; fail twice to see a Retry that failed again.
 */
export const SavingAgain: Story = {
  render: () => ({
    props: {
      labels: LABELS,
      state: 'idle' as FieldSaveState,
      count: 0,
    },
    moduleMetadata: { imports: [FieldSaveStatus, FormField, FormFieldControl, TextField] },
    template: `
      <ui-form-field label="Title" hint="The name of the dataset.">
        <input uiTextField uiFormFieldControl type="text" value="Heart failure cohort" />
      </ui-form-field>
      <p>
        Field status:
        <ui-field-save-status
          [state]="state"
          [settledCount]="count"
          [labels]="labels"
          (retry)="state = 'error'; count = count + 1"
        />
      </p>
      <button type="button" (click)="state = 'saved'; count = count + 1">Save succeeds</button>
      <button type="button" (click)="state = 'error'; count = count + 1">Save fails</button>
      <button type="button" (click)="state = 'unsaved'">Text left uncommitted</button>
    `,
  }),
};
