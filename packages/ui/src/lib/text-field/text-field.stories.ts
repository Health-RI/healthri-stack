import type { Meta, StoryObj } from '@storybook/angular';
import { TextField } from './text-field';

const meta: Meta = {
  title: 'TextField',
};
export default meta;

type Story = StoryObj;

/** Every element and state `uiTextField` applies to, each with a real `<label>`. */
export const AllStates: Story = {
  render: () => ({
    moduleMetadata: { imports: [TextField] },
    template: `
      <p><label for="tf-text">Title</label><br /><input uiTextField id="tf-text" type="text" value="A resource title" /></p>
      <p><label for="tf-empty">Empty with placeholder</label><br /><input uiTextField id="tf-empty" type="text" placeholder="e.g. My dataset" /></p>
      <p><label for="tf-url">Homepage</label><br /><input uiTextField id="tf-url" type="url" value="https://example.org" /></p>
      <p><label for="tf-date">Published on</label><br /><input uiTextField id="tf-date" type="date" value="2026-01-15" /></p>
      <p><label for="tf-disabled">Disabled</label><br /><input uiTextField id="tf-disabled" type="text" value="Read only" disabled /></p>
      <p><label for="tf-area">Description</label><br /><textarea uiTextField id="tf-area" rows="3">A multi-line description.</textarea></p>
    `,
  }),
};
