import type { Meta, StoryObj } from '@storybook/angular';
import {
  FieldSaveStatus,
  type FieldSaveStatusLabels,
} from '../field-save-status/field-save-status';
import type { RepeatableValue } from '../repeatable-value-list/repeatable-values';
import { TagInput, type TagInputLabels } from './tag-input';

const LABELS: TagInputLabels = {
  entry: 'Keywords',
  placeholder: 'Add a value, or several separated by commas',
  language: 'Language',
  add: 'Add or update',
  remove: (value) => `Remove ${value}`,
  removeInvalid: (count) => `Remove ${count} invalid items`,
};

const TITLE_LABELS: TagInputLabels = { ...LABELS, entry: 'Title', placeholder: 'Add a value' };

const SAVE_LABELS: FieldSaveStatusLabels = {
  saved: 'Saved',
  notSaved: 'Not saved',
  retry: 'Retry',
  save: 'Save',
};

const LANGUAGES = ['en', 'nl', 'de', 'fr'];

const KEYWORDS: RepeatableValue[] = [
  { value: 'heart failure', language: 'en' },
  { value: 'hartfalen', language: 'nl' },
  { value: 'cohort study', language: 'en' },
  { value: 'NT-proBNP', language: 'en' },
  { value: 'echocardiography', language: 'en' },
];

const MANY: RepeatableValue[] = [
  'heart failure',
  'cardiology',
  'cohort study',
  'NT-proBNP',
  'echocardiography',
  'ejection fraction',
  'hospital admissions',
  'quality of life',
  'medication adherence',
  'cardiac rehabilitation',
  'left ventricular dysfunction with preserved ejection fraction in older adults',
  'registry',
].map((value) => ({ value }));

const FLAGGED: RepeatableValue[] = [
  { value: 'heart failure' },
  {
    value: 'P5Y',
    errors: ['Looks like a duration (P5Y), not a keyword: is this the temporal coverage?'],
  },
  { value: 'x', errors: ['A keyword has at least 2 characters.'] },
  { value: 'cardiology' },
];

const TITLES: RepeatableValue[] = [
  { value: 'Dutch heart failure registry, 2019-2024', language: 'en' },
  { value: 'Nederlandse hartfalenregistratie, 2019-2024', language: 'nl' },
];

interface TagInputStoryArgs {
  languageTagged: boolean;
  maxPerLanguage: number | null;
  splitOnCommas: boolean;
  disabled: boolean;
}

const meta: Meta<TagInputStoryArgs> = {
  title: 'TagInput',
  argTypes: {
    maxPerLanguage: { control: { type: 'number', min: 1 } },
  },
  args: { languageTagged: true, maxPerLanguage: null, splitOnCommas: true, disabled: false },
  render: (args) => ({
    props: {
      ...args,
      labels: LABELS,
      languages: args.languageTagged ? LANGUAGES : [],
      value: args.languageTagged ? KEYWORDS : KEYWORDS.map(({ value }) => ({ value })),
    },
    moduleMetadata: { imports: [TagInput] },
    template: `
      <ui-tag-input
        [(value)]="value"
        [labels]="labels"
        [languages]="languages"
        [maxPerLanguage]="maxPerLanguage"
        [splitOnCommas]="splitOnCommas"
        [disabled]="disabled"
      />
    `,
  }),
};
export default meta;

type Story = StoryObj<TagInputStoryArgs>;

/**
 * Type a keyword, or several separated by commas, and press Enter. Click a badge to edit it (click
 * it again or press Escape to cancel); Backspace in the empty entry moves to the last badge, and
 * Backspace there removes it.
 */
export const Playground: Story = {};

/** Every state side by side: empty, filled, one value per language, flagged, many, read-only, narrow. */
export const AllStates: Story = {
  render: () => ({
    props: {
      labels: LABELS,
      titleLabels: TITLE_LABELS,
      languages: LANGUAGES,
      keywords: KEYWORDS,
      many: MANY,
      flagged: FLAGGED,
      titles: TITLES,
    },
    moduleMetadata: { imports: [TagInput] },
    template: `
      <div style="display: grid; gap: 2rem; max-inline-size: 48rem">
        <section>
          <h3>Empty</h3>
          <ui-tag-input [labels]="labels" />
        </section>
        <section>
          <h3>Language-tagged</h3>
          <ui-tag-input [value]="keywords" [labels]="labels" [languages]="languages" />
        </section>
        <section>
          <h3>One title per language (en and nl are taken)</h3>
          <ui-tag-input [value]="titles" [labels]="titleLabels" [languages]="languages" [maxPerLanguage]="1" />
        </section>
        <section>
          <h3>Flagged values</h3>
          <ui-tag-input [value]="flagged" [labels]="labels" />
        </section>
        <section>
          <h3>Many values, one too long for a badge</h3>
          <ui-tag-input [value]="many" [labels]="labels" />
        </section>
        <section>
          <h3>Read-only</h3>
          <ui-tag-input [value]="keywords" [labels]="labels" [languages]="languages" [disabled]="true" />
        </section>
        <section style="max-inline-size: 20rem">
          <h3>Narrow</h3>
          <ui-tag-input [value]="keywords" [labels]="labels" [languages]="languages" />
        </section>
      </div>
    `,
  }),
};

/**
 * As a form saving as you type shows it. Adding, editing or removing a value saves the list
 * ("Saved" beside the label). Type a keyword and click elsewhere without pressing Enter: the text
 * is not part of the value yet, so the label offers a Save button that commits it.
 */
export const WithSaveStatus: Story = {
  render: () => ({
    props: {
      labels: LABELS,
      saveLabels: SAVE_LABELS,
      value: KEYWORDS.slice(0, 2).map(({ value }) => ({ value })),
      uncommitted: 'none',
      count: 0,
    },
    moduleMetadata: { imports: [TagInput, FieldSaveStatus] },
    template: `
      <div style="max-inline-size: 40rem">
        <p style="margin: 0 0 0.25rem">
          <span class="field-label">Keywords</span>
          <ui-field-save-status
            [state]="uncommitted === 'left' ? 'unsaved' : count > 0 ? 'saved' : 'idle'"
            [settledCount]="count"
            [labels]="saveLabels"
            (commit)="keywords.commit()"
          />
        </p>
        <ui-tag-input
          #keywords
          [(value)]="value"
          [labels]="labels"
          (valueChange)="count = count + 1"
          (uncommittedChange)="uncommitted = $event"
        />
        <p class="field-hint">Uncommitted text: {{ uncommitted }}. Stored: {{ value.length }} values.</p>
      </div>
    `,
  }),
};
