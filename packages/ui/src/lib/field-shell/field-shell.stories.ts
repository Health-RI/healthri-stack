import { signal } from '@angular/core';
import type { Meta, StoryObj } from '@storybook/angular';
import { ControlState, type ControlValidity } from '../control-state/control-state';
import {
  FieldSaveStatus,
  type FieldSaveState,
  type FieldSaveStatusLabels,
} from '../field-save-status/field-save-status';
import { FormFieldControl } from '../form-field/form-field-control';
import { TextField } from '../text-field/text-field';
import { FieldShell, type FieldShellLabels } from './field-shell';

const LABELS: FieldShellLabels = { required: 'Required', recommended: 'Recommended' };
const SAVE_LABELS: FieldSaveStatusLabels = {
  saved: 'Saved',
  notSaved: 'Not saved',
  retry: 'Retry',
  save: 'Save',
};
const IMPORTS = [FieldShell, FieldSaveStatus, ControlState, FormFieldControl, TextField];

type ValidityOption = ControlValidity | 'none';

interface FieldShellStoryArgs {
  label: string;
  hint: string;
  help: string;
  error: string;
  required: boolean;
  recommended: boolean;
  framed: boolean;
  saveState: FieldSaveState;
  validity: ValidityOption;
  saving: boolean;
}

const meta: Meta<FieldShellStoryArgs> = {
  title: 'FieldShell',
  argTypes: {
    saveState: { control: 'inline-radio', options: ['idle', 'saved', 'error', 'unsaved'] },
    validity: { control: 'inline-radio', options: ['none', 'valid', 'invalid'] },
  },
  args: {
    label: 'Title',
    hint: 'The name of the dataset, as people would search for it.',
    help: 'Use the name the dataset is published under.',
    error: '',
    required: true,
    recommended: false,
    framed: true,
    saveState: 'saved',
    validity: 'valid',
    saving: false,
  },
  render: (args) => ({
    props: {
      ...args,
      hint: args.hint || null,
      help: args.help || null,
      error: args.error || null,
      validity: args.validity === 'none' ? null : args.validity,
      labels: LABELS,
      saveLabels: SAVE_LABELS,
    },
    moduleMetadata: { imports: IMPORTS },
    template: `
      <div style="max-width: 36rem">
        <ui-field-shell [label]="label" [hint]="hint" [help]="help" [error]="error" [required]="required"
          [recommended]="recommended" [framed]="framed" [labels]="labels">
          <ui-field-save-status uiFieldShellAside [state]="saveState" [labels]="saveLabels" />
          <ui-control-state [validity]="validity" [saving]="saving" [block]="true">
            <input uiTextField uiFormFieldControl type="text" value="Heart failure cohort 2019-2024" />
          </ui-control-state>
        </ui-field-shell>
      </div>
    `,
  }),
};
export default meta;

type Story = StoryObj<FieldShellStoryArgs>;

export const Playground: Story = {};

/**
 * Every part of a field and every state it passes through, as fairdata-form's form workspace shows
 * them: plain, required, recommended, described and helped, saving, saved, not saved, invalid,
 * unframed, and in a narrow column.
 */
export const AllStates: Story = {
  render: () => ({
    props: { labels: LABELS, saveLabels: SAVE_LABELS },
    moduleMetadata: { imports: IMPORTS },
    template: `
      <div class="form-stack" style="max-width: 36rem">
        <ui-field-shell label="Version notes" [labels]="labels">
          <ui-control-state [block]="true">
            <input uiTextField uiFormFieldControl type="text" />
          </ui-control-state>
        </ui-field-shell>

        <ui-field-shell label="Title" [required]="true" [labels]="labels">
          <ui-control-state validity="valid" [block]="true">
            <input uiTextField uiFormFieldControl type="text" value="Heart failure cohort 2019-2024" />
          </ui-control-state>
        </ui-field-shell>

        <ui-field-shell label="Keywords" [recommended]="true" [labels]="labels"
          hint="Words people would search for, one at a time."
          help="Prefer terms from MeSH where one fits.">
          <ui-control-state [block]="true">
            <input uiTextField uiFormFieldControl type="text" value="cardiology" />
          </ui-control-state>
        </ui-field-shell>

        <ui-field-shell label="Landing page" [recommended]="true" [labels]="labels">
          <ui-field-save-status uiFieldShellAside state="idle" [labels]="saveLabels" />
          <ui-control-state validity="valid" [saving]="true" [block]="true">
            <input uiTextField uiFormFieldControl type="url" value="https://example.org/datasets/heart-failure" />
          </ui-control-state>
        </ui-field-shell>

        <ui-field-shell label="Description" [required]="true" [labels]="labels">
          <ui-field-save-status uiFieldShellAside state="saved" [labels]="saveLabels" />
          <ui-control-state validity="valid" [block]="true">
            <textarea uiTextField uiFormFieldControl rows="4">Adults with chronic heart failure followed for five years after diagnosis in three Dutch academic hospitals.</textarea>
          </ui-control-state>
        </ui-field-shell>

        <ui-field-shell label="Contact email" [required]="true" [labels]="labels">
          <ui-field-save-status uiFieldShellAside state="error" [labels]="saveLabels" />
          <ui-control-state validity="valid" [block]="true">
            <input uiTextField uiFormFieldControl type="email" value="datadesk@example.org" />
          </ui-control-state>
        </ui-field-shell>

        <ui-field-shell label="Spatial resolution" [labels]="labels" error="Enter a number, such as 2.5.">
          <ui-control-state validity="invalid" [block]="true">
            <input uiTextField uiFormFieldControl type="text" value="about 2 km" />
          </ui-control-state>
        </ui-field-shell>

        <ui-field-shell label="Publisher" [required]="true" [framed]="false" [labels]="labels"
          hint="Unframed, on the page itself." error="This field is required.">
          <ui-control-state validity="invalid" [block]="true">
            <input uiTextField uiFormFieldControl type="text" />
          </ui-control-state>
        </ui-field-shell>

        <ui-field-shell label="Read-only preview" [labels]="labels" hint="Disabled, as the modelling preview shows a field.">
          <ui-control-state [block]="true">
            <input uiTextField uiFormFieldControl type="text" value="Heart failure cohort" disabled />
          </ui-control-state>
        </ui-field-shell>

        <div style="max-width: 18rem">
          <ui-field-shell label="Temporal coverage of the data collection" [recommended]="true" [labels]="labels"
            hint="A narrow column: the save status wraps under the label.">
            <ui-field-save-status uiFieldShellAside state="saved" [labels]="saveLabels" />
            <ui-control-state validity="valid" [block]="true">
              <input uiTextField uiFormFieldControl type="text" value="2019-2024" />
            </ui-control-state>
          </ui-field-shell>
        </div>
      </div>
    `,
  }),
};

/**
 * A field that saves as you type, the way fairdata-form runs it: a save starts once typing pauses
 * for a second, a spinner shows in the control while it is in flight, and then "Saved" (or "Not
 * saved" with Retry) shows beside the label and the validity icon in the control. A landing page
 * must start with https:// here. The timing in this story stands in for the consumer's autosave.
 */
export const SavingAsYouType: Story = {
  render: () => {
    const value = signal('https://example.org/datasets/heart-failure');
    const saving = signal(false);
    const validity = signal<ControlValidity | null>('valid');
    const saveState = signal<FieldSaveState>('idle');
    const settled = signal(0);
    const fail = signal(false);
    let pause: ReturnType<typeof setTimeout> | undefined;

    const save = (): void => {
      saving.set(true);
      setTimeout(() => {
        saving.set(false);
        settled.update((count) => count + 1);
        if (fail()) {
          saveState.set('error');
          return;
        }
        saveState.set('saved');
        validity.set(value().startsWith('https://') ? 'valid' : 'invalid');
      }, 400);
    };

    return {
      props: {
        labels: LABELS,
        saveLabels: SAVE_LABELS,
        value,
        saving,
        validity,
        saveState,
        settled,
        fail,
        save,
        onInput: (event: Event) => {
          value.set((event.target as HTMLInputElement).value);
          clearTimeout(pause);
          pause = setTimeout(save, 1000);
        },
      },
      moduleMetadata: { imports: IMPORTS },
      template: `
        <div style="max-width: 36rem">
          <ui-field-shell label="Landing page" [recommended]="true" [labels]="labels"
            hint="The web page about this dataset."
            [error]="validity() === 'invalid' ? 'Enter a web address that starts with https://' : null">
            <ui-field-save-status uiFieldShellAside [state]="saveState()" [settledCount]="settled()"
              [labels]="saveLabels" (retry)="save()" />
            <ui-control-state [validity]="validity()" [saving]="saving()" [block]="true">
              <input uiTextField uiFormFieldControl type="url" placeholder="https://"
                [value]="value()" (input)="onInput($event)" />
            </ui-control-state>
          </ui-field-shell>
          <p>
            <label><input type="checkbox" [checked]="fail()" (change)="fail.set(!fail())" /> Make the next save fail</label>
          </p>
        </div>
      `,
    };
  },
};
