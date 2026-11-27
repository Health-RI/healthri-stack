import type { Meta, StoryObj } from '@storybook/angular';
import type { RepeatableValue } from '../repeatable-value-list/repeatable-values';
import { TextBlockList, type TextBlockListLabels } from './text-block-list';

const LABELS: TextBlockListLabels = {
  entry: 'Description',
  placeholder: 'Write a text, then add it to the list',
  language: 'Language',
  add: 'Add',
  remove: () => 'Remove this text',
  removeInvalid: (count) => `Remove ${count} invalid items`,
};

const LANGUAGES = ['en', 'nl', 'de', 'fr'];

const DESCRIPTIONS: RepeatableValue[] = [
  {
    value:
      'A prospective cohort of 1,200 adults admitted with heart failure in eight Dutch hospitals.\nFollow-up visits every six months for five years (P5Y), with echocardiography and NT-proBNP at each visit.',
    language: 'en',
  },
  {
    value:
      'Een prospectief cohort van 1.200 volwassenen die met hartfalen zijn opgenomen in acht Nederlandse ziekenhuizen.',
    language: 'nl',
  },
];

const FLAGGED: RepeatableValue[] = [
  DESCRIPTIONS[0] as RepeatableValue,
  { value: 'TODO', language: 'en', errors: ['A description has at least 20 characters.'] },
  {
    value: 'Zie boven.',
    language: 'nl',
    errors: ['A description has at least 20 characters.', 'More than one description in nl.'],
  },
];

interface TextBlockListStoryArgs {
  maxPerLanguage: number | null;
  disabled: boolean;
}

const meta: Meta<TextBlockListStoryArgs> = {
  title: 'TextBlockList',
  argTypes: {
    maxPerLanguage: { control: { type: 'number', min: 1 } },
  },
  args: { maxPerLanguage: 1, disabled: false },
  render: (args) => ({
    props: { ...args, labels: LABELS, languages: LANGUAGES, value: DESCRIPTIONS },
    moduleMetadata: { imports: [TextBlockList] },
    template: `
      <div style="max-inline-size: 48rem">
        <ui-text-block-list
          [(value)]="value"
          [labels]="labels"
          [languages]="languages"
          [maxPerLanguage]="maxPerLanguage"
          [disabled]="disabled"
        />
      </div>
    `,
  }),
};
export default meta;

type Story = StoryObj<TextBlockListStoryArgs>;

/**
 * One description per language: en and nl are taken, so the picker offers de or fr. Enter starts a
 * new line; Ctrl+Enter (Cmd+Enter on a Mac) or Add commits. Click a row to edit it.
 */
export const Playground: Story = {};

/** Every state side by side: empty, filled, flagged, read-only, narrow. */
export const AllStates: Story = {
  render: () => ({
    props: { labels: LABELS, languages: LANGUAGES, descriptions: DESCRIPTIONS, flagged: FLAGGED },
    moduleMetadata: { imports: [TextBlockList] },
    template: `
      <div style="display: grid; gap: 2rem; max-inline-size: 48rem">
        <section>
          <h3>Empty, without languages</h3>
          <ui-text-block-list [labels]="labels" />
        </section>
        <section>
          <h3>Language-tagged</h3>
          <ui-text-block-list [value]="descriptions" [labels]="labels" [languages]="languages" />
        </section>
        <section>
          <h3>Flagged values</h3>
          <ui-text-block-list [value]="flagged" [labels]="labels" [languages]="languages" />
        </section>
        <section>
          <h3>Read-only</h3>
          <ui-text-block-list [value]="descriptions" [labels]="labels" [languages]="languages" [disabled]="true" />
        </section>
        <section style="max-inline-size: 20rem">
          <h3>Narrow</h3>
          <ui-text-block-list [value]="descriptions" [labels]="labels" [languages]="languages" />
        </section>
      </div>
    `,
  }),
};

/** Write, edit and remove descriptions, and watch the list the consumer would save. */
export const Editing: Story = {
  render: () => ({
    props: { labels: LABELS, languages: LANGUAGES, value: DESCRIPTIONS.slice(0, 1) },
    moduleMetadata: { imports: [TextBlockList] },
    template: `
      <div style="max-inline-size: 48rem">
        <ui-text-block-list [(value)]="value" [labels]="labels" [languages]="languages" [maxPerLanguage]="1" />
        <p class="field-hint">Stored: {{ value.length }} descriptions.</p>
      </div>
    `,
  }),
};
