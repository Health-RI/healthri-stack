import type { Meta, StoryObj } from '@storybook/angular';
import {
  type Requirement,
  RequirementBadge,
  type RequirementBadgeLabels,
} from './requirement-badge';

const LABELS: RequirementBadgeLabels = { required: 'Required', recommended: 'Recommended' };

interface RequirementBadgeStoryArgs {
  kind: Requirement;
}

const meta: Meta<RequirementBadgeStoryArgs> = {
  title: 'RequirementBadge',
  argTypes: {
    kind: { control: 'inline-radio', options: ['required', 'recommended'] },
  },
  args: { kind: 'recommended' },
  render: (args) => ({
    props: { ...args, labels: LABELS },
    moduleMetadata: { imports: [RequirementBadge] },
    template: `<span class="field-label">Keywords<ui-requirement-badge [kind]="kind" [labels]="labels" /></span>`,
  }),
};
export default meta;

type Story = StoryObj<RequirementBadgeStoryArgs>;

export const Playground: Story = {};

/** Both markers after a label, on the page and on a field's muted block, and both together. */
export const AllStates: Story = {
  render: () => ({
    props: { labels: LABELS },
    moduleMetadata: { imports: [RequirementBadge] },
    template: `
      <div style="display: flex; flex-direction: column; gap: 0.75rem">
        <span class="field-label">Title<ui-requirement-badge kind="required" [labels]="labels" /></span>
        <span class="field-label">Keywords<ui-requirement-badge kind="recommended" [labels]="labels" /></span>
        <span class="field-label">
          Contact point<ui-requirement-badge kind="required" [labels]="labels" /><ui-requirement-badge kind="recommended" [labels]="labels" />
        </span>
        <div style="padding: 0.75rem 1rem; background: var(--color-surface-muted); border-radius: var(--radius-md)">
          <span class="field-label">Theme<ui-requirement-badge kind="recommended" [labels]="labels" /></span>
        </div>
        <div style="max-width: 10rem">
          <span class="field-label">A rather long label that wraps in a narrow column<ui-requirement-badge kind="recommended" [labels]="labels" /></span>
        </div>
      </div>
    `,
  }),
};
