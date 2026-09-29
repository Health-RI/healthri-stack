import type { Meta, StoryObj } from '@storybook/angular';
import { Button, type ButtonVariant } from './button';

const VARIANTS: ButtonVariant[] = ['primary', 'outline'];

interface ButtonStoryArgs {
  variant: ButtonVariant;
  label: string;
  disabled: boolean;
}

const meta: Meta<ButtonStoryArgs> = {
  title: 'Button',
  argTypes: {
    variant: { control: 'inline-radio', options: VARIANTS },
  },
  args: {
    variant: 'primary',
    label: 'Save',
    disabled: false,
  },
  render: (args) => ({
    props: args,
    moduleMetadata: { imports: [Button] },
    template: `<button uiButton type="button" [variant]="variant" [disabled]="disabled">{{ label }}</button>`,
  }),
};
export default meta;

type Story = StoryObj<ButtonStoryArgs>;

export const Playground: Story = {};

/** Every variant, enabled and disabled - the whole `.btn` matrix at a glance. */
export const AllVariants: Story = {
  render: () => ({
    props: { variants: VARIANTS },
    moduleMetadata: { imports: [Button] },
    template: `
      @for (variant of variants; track variant) {
        <p style="display: flex; gap: 0.5rem">
          <button uiButton type="button" [variant]="variant">{{ variant }}</button>
          <button uiButton type="button" [variant]="variant" disabled>{{ variant }} disabled</button>
        </p>
      }
    `,
  }),
};

/** `uiButton` on an `<a>` keeps real link semantics (middle-click, "open in new tab"). */
export const AsLink: Story = {
  render: () => ({
    moduleMetadata: { imports: [Button] },
    template: `<a uiButton variant="outline" href="#">Cancel</a>`,
  }),
};
