import type { Meta, StoryObj } from '@storybook/angular';
import { Checkbox } from './checkbox';

const meta: Meta = {
  title: 'Checkbox',
};
export default meta;

type Story = StoryObj;

/** Checked, unchecked and disabled, each inside its own `<label>`. */
export const AllStates: Story = {
  render: () => ({
    moduleMetadata: { imports: [Checkbox] },
    template: `
      <p><label><input uiCheckbox type="checkbox" checked /> Abstract schema</label></p>
      <p><label><input uiCheckbox type="checkbox" /> Unchecked</label></p>
      <p><label><input uiCheckbox type="checkbox" checked disabled /> Disabled</label></p>
    `,
  }),
};
