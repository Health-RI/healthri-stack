import type { Meta, StoryObj } from '@storybook/angular';
import { Banner, type BannerVariant } from './banner';

const VARIANTS: BannerVariant[] = ['danger', 'success'];

interface BannerStoryArgs {
  variant: BannerVariant;
  message: string;
}

const meta: Meta<BannerStoryArgs> = {
  title: 'Banner',
  argTypes: {
    variant: { control: 'inline-radio', options: VARIANTS },
  },
  args: {
    variant: 'danger',
    message: 'Unable to load this resource.',
  },
  render: (args) => ({
    props: args,
    moduleMetadata: { imports: [Banner] },
    template: `<ui-banner [variant]="variant">{{ message }}</ui-banner>`,
  }),
};
export default meta;

type Story = StoryObj<BannerStoryArgs>;

export const Playground: Story = {};

/** Every variant, plus one holding a list: the reason it takes projected content. */
export const AllVariants: Story = {
  render: () => ({
    moduleMetadata: { imports: [Banner] },
    template: `
      <ui-banner variant="danger">Unable to load this resource.</ui-banner>
      <ui-banner variant="success">Your draft was saved.</ui-banner>
      <ui-banner variant="danger">
        <p>This request can't be submitted yet:</p>
        <ul>
          <li>The project title is required.</li>
          <li>Confirm that the information is correct.</li>
        </ul>
      </ui-banner>
    `,
  }),
};
