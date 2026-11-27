import type { Meta, StoryObj } from '@storybook/angular';
import { SaveStatus, type SaveStatusLabels, type SaveStatusState } from './save-status';

const STATES: SaveStatusState[] = ['idle', 'saving', 'saved', 'error'];

const LABELS: SaveStatusLabels = { saving: 'Saving…', saved: 'Saved', error: 'Not saved' };

interface SaveStatusStoryArgs {
  state: SaveStatusState;
}

const meta: Meta<SaveStatusStoryArgs> = {
  title: 'SaveStatus',
  argTypes: {
    state: { control: 'inline-radio', options: STATES },
  },
  args: { state: 'saving' },
  render: (args) => ({
    props: { ...args, labels: LABELS },
    moduleMetadata: { imports: [SaveStatus] },
    template: `<ui-save-status [state]="state" [labels]="labels" />`,
  }),
};
export default meta;

type Story = StoryObj<SaveStatusStoryArgs>;

/**
 * Switch the state to see the timing: "Saving…" waits 400 ms before it shows, "Saved" leaves by
 * itself after about two seconds, "Not saved" stays.
 */
export const Playground: Story = {};

/** Every state side by side. "Saved" fades out after a moment; reload the story to see it again. */
export const AllStates: Story = {
  render: () => ({
    props: { states: STATES, labels: LABELS },
    moduleMetadata: { imports: [SaveStatus] },
    template: `
      <dl style="display: grid; grid-template-columns: max-content 1fr; gap: 0.5rem 1rem">
        @for (state of states; track state) {
          <dt>{{ state }}</dt>
          <dd style="margin: 0"><ui-save-status [state]="state" [labels]="labels" /></dd>
        }
      </dl>
    `,
  }),
};
