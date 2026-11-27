import type { Meta, StoryObj } from '@storybook/angular';
import { RemoveInvalid, type RemoveInvalidLabels } from './remove-invalid';

const LABELS: RemoveInvalidLabels = {
  remove: (count) => (count === 1 ? 'Remove 1 invalid item' : `Remove ${count} invalid items`),
};

interface RemoveInvalidStoryArgs {
  count: number;
  disabled: boolean;
}

const meta: Meta<RemoveInvalidStoryArgs> = {
  title: 'RemoveInvalid',
  argTypes: { count: { control: { type: 'number', min: 0 } } },
  args: { count: 3, disabled: false },
  render: (args) => ({
    props: { ...args, labels: LABELS },
    moduleMetadata: { imports: [RemoveInvalid] },
    template: `<ui-remove-invalid [count]="count" [labels]="labels" [disabled]="disabled" />`,
  }),
};
export default meta;

type Story = StoryObj<RemoveInvalidStoryArgs>;

/** Set the count to 0 or 1 to see it go: one flagged value is removed with its own button. */
export const Playground: Story = {};

/** Every state: none or one flagged (nothing shows), several, many, read-only (nothing shows). */
export const AllStates: Story = {
  render: () => ({
    props: { labels: LABELS, counts: [0, 1, 2, 17] },
    moduleMetadata: { imports: [RemoveInvalid] },
    template: `
      <dl style="display: grid; grid-template-columns: max-content 1fr; gap: 0.5rem 1rem; align-items: center">
        @for (count of counts; track count) {
          <dt>{{ count }} flagged</dt>
          <dd style="margin: 0"><ui-remove-invalid [count]="count" [labels]="labels" /></dd>
        }
        <dt>read-only</dt>
        <dd style="margin: 0"><ui-remove-invalid [count]="3" [labels]="labels" [disabled]="true" /></dd>
      </dl>
    `,
  }),
};

/** Remove the flagged keywords of a list in one click. */
export const RemovingFlagged: Story = {
  render: () => ({
    props: {
      labels: LABELS,
      values: [
        { value: 'heart failure', invalid: false },
        { value: 'P5Y', invalid: true },
        { value: 'x', invalid: true },
        { value: 'cardiology', invalid: false },
      ],
      countInvalid: (values: readonly { invalid: boolean }[]) =>
        values.filter((item) => item.invalid).length,
      valid: (values: readonly { invalid: boolean }[]) => values.filter((item) => !item.invalid),
    },
    moduleMetadata: { imports: [RemoveInvalid] },
    template: `
      <ul>
        @for (item of values; track item.value) {
          <li>{{ item.value }}@if (item.invalid) { (invalid)}</li>
        }
      </ul>
      <ui-remove-invalid [count]="countInvalid(values)" [labels]="labels" (remove)="values = valid(values)" />
    `,
  }),
};
