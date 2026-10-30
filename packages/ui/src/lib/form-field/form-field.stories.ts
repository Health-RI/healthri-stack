import type { Meta, StoryObj } from '@storybook/angular';
import { Select } from '../select/select';
import { TextField } from '../text-field/text-field';
import { FormField } from './form-field';
import { FormFieldControl } from './form-field-control';

interface FormFieldStoryArgs {
  label: string;
  hint: string;
  error: string;
  required: boolean;
}

const meta: Meta<FormFieldStoryArgs> = {
  title: 'FormField',
  args: {
    label: 'Request title',
    hint: 'A short name for your request.',
    error: '',
    required: true,
  },
  render: (args) => ({
    props: { ...args, error: args.error || null, hint: args.hint || null },
    moduleMetadata: { imports: [FormField, FormFieldControl, TextField] },
    template: `
      <ui-form-field [label]="label" [hint]="hint" [error]="error" [required]="required">
        <input uiTextField uiFormFieldControl type="text" />
      </ui-form-field>
    `,
  }),
};
export default meta;

type Story = StoryObj<FormFieldStoryArgs>;

export const Playground: Story = {};

/** The states a field goes through, and the control types it wraps. */
export const AllStates: Story = {
  render: () => ({
    moduleMetadata: { imports: [FormField, FormFieldControl, TextField, Select] },
    template: `
      <div style="display: flex; flex-direction: column; gap: 1.25rem; max-width: 28rem">
        <ui-form-field label="Plain">
          <input uiTextField uiFormFieldControl type="text" />
        </ui-form-field>
        <ui-form-field label="Required, with a hint" hint="Use the name on your institute's letterhead." [required]="true">
          <input uiTextField uiFormFieldControl type="text" />
        </ui-form-field>
        <ui-form-field label="With an error" error="This field is required." [required]="true">
          <input uiTextField uiFormFieldControl type="text" />
        </ui-form-field>
        <ui-form-field label="Hint and error together" hint="E.g. +31 6 12345678" error="Enter a valid phone number.">
          <input uiTextField uiFormFieldControl type="tel" value="12" />
        </ui-form-field>
        <ui-form-field label="Description" hint="Plain text, up to a few paragraphs.">
          <textarea uiTextField uiFormFieldControl rows="3"></textarea>
        </ui-form-field>
        <ui-form-field label="Country">
          <select uiSelect uiFormFieldControl>
            <option>Netherlands</option>
            <option>Belgium</option>
          </select>
        </ui-form-field>
        <ui-form-field label="Disabled">
          <input uiTextField uiFormFieldControl type="text" value="Read only" disabled />
        </ui-form-field>
      </div>
    `,
  }),
};
