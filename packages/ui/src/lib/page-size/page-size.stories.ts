import type { Meta, StoryObj } from '@storybook/angular';
import { PageSize } from './page-size';

const meta: Meta<PageSize> = {
  title: 'PageSize',
  component: PageSize,
  args: { label: 'Per page', sizes: [10, 25, 50, 100], size: 25 },
};
export default meta;

type Story = StoryObj<PageSize>;

export const Playground: Story = {};
