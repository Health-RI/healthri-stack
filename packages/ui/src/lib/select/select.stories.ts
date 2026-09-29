import type { Meta, StoryObj } from '@storybook/angular';
import { Select } from './select';

const meta: Meta = {
  title: 'Select',
};
export default meta;

type Story = StoryObj;

/** Single and `multiple` selects, plus disabled - `multiple` drops the dropdown chevron. */
export const AllStates: Story = {
  render: () => ({
    moduleMetadata: { imports: [Select] },
    template: `
      <p>
        <label for="sel-single">Status</label><br />
        <select uiSelect id="sel-single"><option>draft</option><option selected>published</option></select>
      </p>
      <p>
        <label for="sel-disabled">Disabled</label><br />
        <select uiSelect id="sel-disabled" disabled><option>published</option></select>
      </p>
      <p>
        <label for="sel-multiple">Extends schemas</label><br />
        <select uiSelect id="sel-multiple" multiple><option selected>DCAT-AP Dataset</option><option>Health-RI Core</option><option selected>Distribution</option></select>
      </p>
    `,
  }),
};
