import type { Meta, StoryObj } from '@storybook/angular';
import type { RepeatableValue } from '../repeatable-value-list/repeatable-values';
import { UrlList, type UrlListLabels } from './url-list';

const LABELS: UrlListLabels = {
  entry: 'Landing page',
  placeholder: 'Add a URL',
  language: 'Language',
  add: 'Add or update',
  edit: (url) => `Edit ${url}`,
  remove: (url) => `Remove ${url}`,
  removeInvalid: (count) => `Remove ${count} invalid items`,
};

const PAGES: RepeatableValue[] = [
  { value: 'https://example.org/datasets/dutch-heart-failure-registry' },
  { value: 'https://example.org/data-access/request?dataset=hf-registry&lang=en,nl' },
];

const FLAGGED: RepeatableValue[] = [
  PAGES[0] as RepeatableValue,
  { value: 'example.org/registry', errors: ['Not a URL: it needs a scheme, such as https://.'] },
  { value: 'javascript:void(0)', errors: ['Only http and https addresses are allowed.'] },
];

interface UrlListStoryArgs {
  disabled: boolean;
}

const meta: Meta<UrlListStoryArgs> = {
  title: 'UrlList',
  args: { disabled: false },
  render: (args) => ({
    props: { ...args, labels: LABELS, value: PAGES },
    moduleMetadata: { imports: [UrlList] },
    template: `
      <div style="max-inline-size: 48rem">
        <ui-url-list [(value)]="value" [labels]="labels" [disabled]="disabled" />
      </div>
    `,
  }),
};
export default meta;

type Story = StoryObj<UrlListStoryArgs>;

/** Paste a URL and press Enter; the pencil edits one, the link opens it in a new tab. */
export const Playground: Story = {};

/**
 * Every state side by side: empty, filled, flagged (a value that isn't a web address stays plain
 * text, never a link), language-tagged, read-only, narrow.
 */
export const AllStates: Story = {
  render: () => ({
    props: {
      labels: LABELS,
      pages: PAGES,
      flagged: FLAGGED,
      tagged: [
        { value: 'https://example.org/en/registry', language: 'en' },
        { value: 'https://example.org/nl/registratie', language: 'nl' },
      ],
      languages: ['en', 'nl'],
    },
    moduleMetadata: { imports: [UrlList] },
    template: `
      <div style="display: grid; gap: 2rem; max-inline-size: 48rem">
        <section>
          <h3>Empty</h3>
          <ui-url-list [labels]="labels" />
        </section>
        <section>
          <h3>Filled</h3>
          <ui-url-list [value]="pages" [labels]="labels" />
        </section>
        <section>
          <h3>Flagged values</h3>
          <ui-url-list [value]="flagged" [labels]="labels" />
        </section>
        <section>
          <h3>Language-tagged</h3>
          <ui-url-list [value]="tagged" [labels]="labels" [languages]="languages" />
        </section>
        <section>
          <h3>Read-only</h3>
          <ui-url-list [value]="pages" [labels]="labels" [disabled]="true" />
        </section>
        <section style="max-inline-size: 20rem">
          <h3>Narrow</h3>
          <ui-url-list [value]="pages" [labels]="labels" />
        </section>
      </div>
    `,
  }),
};
