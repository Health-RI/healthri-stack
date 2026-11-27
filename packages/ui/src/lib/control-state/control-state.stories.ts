import { signal } from '@angular/core';
import type { Meta, StoryObj } from '@storybook/angular';
import { Select } from '../select/select';
import { TextField } from '../text-field/text-field';
import { ControlState, type ControlValidity } from './control-state';

type ValidityOption = ControlValidity | 'none';

interface ControlStateStoryArgs {
  validity: ValidityOption;
  saving: boolean;
}

const meta: Meta<ControlStateStoryArgs> = {
  title: 'ControlState',
  argTypes: {
    validity: { control: 'inline-radio', options: ['none', 'valid', 'invalid'] },
  },
  args: { validity: 'valid', saving: false },
  render: (args) => ({
    props: { validity: args.validity === 'none' ? null : args.validity, saving: args.saving },
    moduleMetadata: { imports: [ControlState, TextField] },
    template: `
      <label for="cs-playground">Title</label><br />
      <ui-control-state [validity]="validity" [saving]="saving">
        <input uiTextField id="cs-playground" type="text" value="Heart failure cohort 2019-2024" />
      </ui-control-state>
    `,
  }),
};
export default meta;

type Story = StoryObj<ControlStateStoryArgs>;

export const Playground: Story = {};

/** Every state on every kind of control it wraps, light and narrow. */
export const AllStates: Story = {
  render: () => ({
    props: {
      rows: [
        { name: 'Unchecked', validity: null, saving: false },
        { name: 'Valid', validity: 'valid', saving: false },
        { name: 'Invalid', validity: 'invalid', saving: false },
        { name: 'Saving (unchecked)', validity: null, saving: true },
        { name: 'Saving (was invalid)', validity: 'invalid', saving: true },
      ],
    },
    moduleMetadata: { imports: [ControlState, TextField, Select] },
    template: `
      <table style="border-collapse: separate; border-spacing: 1rem 0.75rem">
        <thead>
          <tr><th></th><th>Text</th><th>Date</th><th>Select</th><th>Textarea</th></tr>
        </thead>
        <tbody>
          @for (row of rows; track row.name) {
            <tr>
              <th scope="row" style="text-align: start">{{ row.name }}</th>
              <td>
                <ui-control-state [validity]="row.validity" [saving]="row.saving">
                  <input uiTextField type="text" value="Heart failure cohort" [attr.aria-label]="row.name + ' title'" />
                </ui-control-state>
              </td>
              <td>
                <ui-control-state [validity]="row.validity" [saving]="row.saving">
                  <input uiTextField type="date" value="2024-03-01" [attr.aria-label]="row.name + ' issued'" />
                </ui-control-state>
              </td>
              <td>
                <ui-control-state [validity]="row.validity" [saving]="row.saving">
                  <select uiSelect [attr.aria-label]="row.name + ' access rights'">
                    <option>Restricted</option>
                    <option>Public</option>
                  </select>
                </ui-control-state>
              </td>
              <td>
                <ui-control-state [validity]="row.validity" [saving]="row.saving">
                  <textarea uiTextField rows="2" [attr.aria-label]="row.name + ' description'">Patients with chronic heart failure.</textarea>
                </ui-control-state>
              </td>
            </tr>
          }
        </tbody>
      </table>
      <p>Full width, in a narrow column:</p>
      <div style="max-width: 16rem">
        <ui-control-state validity="invalid" [block]="true">
          <input uiTextField type="url" value="not a url" aria-label="Narrow landing page" />
        </ui-control-state>
      </div>
    `,
  }),
};

/**
 * A save as the original runs it: the spinner replaces the icon while the save is in flight and
 * stays 500ms after a fast one, then the outcome's icon takes its place.
 */
export const Saving: Story = {
  render: () => {
    const validity = signal<ControlValidity | null>(null);
    const saving = signal(false);
    return {
      props: {
        validity,
        saving,
        settle: (outcome: ControlValidity) => {
          saving.set(true);
          setTimeout(() => {
            saving.set(false);
            validity.set(outcome);
          }, 150);
        },
      },
      moduleMetadata: { imports: [ControlState, TextField] },
      template: `
        <label for="cs-saving">Landing page</label><br />
        <ui-control-state [validity]="validity()" [saving]="saving()">
          <input uiTextField id="cs-saving" type="url" value="https://example.org/datasets/heart-failure" />
        </ui-control-state>
        <p>
          <button type="button" (click)="settle('valid')">A fast save, valid</button>
          <button type="button" (click)="settle('invalid')">A fast save, invalid</button>
          <button type="button" (click)="saving.set(!saving())">Toggle a long save</button>
        </p>
      `,
    };
  },
};
