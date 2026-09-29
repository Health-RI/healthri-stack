import type { Meta, StoryObj } from '@storybook/angular';
import { Dropdown, type DropdownInputType } from './dropdown';

interface DropdownStoryArgs {
  value: string;
  suggestions: string[];
  type: DropdownInputType;
  ariaLabel: string;
}

const meta: Meta<DropdownStoryArgs> = {
  title: 'Dropdown',
  argTypes: {
    type: { control: 'inline-radio', options: ['text', 'url'] satisfies DropdownInputType[] },
  },
  args: {
    value: '',
    suggestions: [
      'http://www.w3.org/ns/dcat#Dataset',
      'http://www.w3.org/ns/dcat#Distribution',
      'http://www.w3.org/ns/dcat#Catalog',
    ],
    type: 'url',
    ariaLabel: 'Value',
  },
  render: (args) => ({
    props: args,
    moduleMetadata: { imports: [Dropdown] },
    template: `<ui-dropdown [value]="value" [suggestions]="suggestions" [type]="type" [ariaLabel]="ariaLabel" />`,
  }),
};
export default meta;

type Story = StoryObj<DropdownStoryArgs>;

/** Focus the input to open the suggestion list; arrow keys move through it, Enter picks one. */
export const Playground: Story = {};

/** No suggestions: the popup never opens, leaving a plain themed input. */
export const NoSuggestions: Story = {
  args: { suggestions: [], value: 'https://example.org' },
};
