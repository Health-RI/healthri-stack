import type { Meta, StoryObj } from '@storybook/angular';
import { InlineEdit, type InlineEditLabels } from './inline-edit';

const NAME_LABELS: InlineEditLabels = {
  edit: 'Edit name',
  control: 'Name',
  placeholder: 'Add a name',
};

const SUMMARY_LABELS: InlineEditLabels = {
  edit: 'Edit short description',
  control: 'Short description',
  placeholder: 'Add a short description',
};

const NAME = 'Dutch heart failure registry';
const SUMMARY =
  'Admissions, echocardiography and NT-proBNP of 1,200 adults with heart failure.\nFollowed every six months for five years.';

interface InlineEditStoryArgs {
  value: string;
  multiline: boolean;
  required: boolean;
  disabled: boolean;
}

const meta: Meta<InlineEditStoryArgs> = {
  title: 'InlineEdit',
  args: { value: NAME, multiline: false, required: true, disabled: false },
  render: (args) => ({
    props: { ...args, labels: NAME_LABELS },
    moduleMetadata: { imports: [InlineEdit] },
    template: `
      <ui-inline-edit
        [(value)]="value"
        [labels]="labels"
        [multiline]="multiline"
        [required]="required"
        [disabled]="disabled"
      />
    `,
  }),
};
export default meta;

type Story = StoryObj<InlineEditStoryArgs>;

/** Click the text (or Tab to it and press Enter); Enter or clicking away commits, Escape cancels. */
export const Playground: Story = {};

/** Every state: in a heading, multi-line, empty (its placeholder), read-only, narrow. */
export const AllStates: Story = {
  render: () => ({
    props: { name: NAME, summary: SUMMARY, nameLabels: NAME_LABELS, summaryLabels: SUMMARY_LABELS },
    moduleMetadata: { imports: [InlineEdit] },
    template: `
      <div style="display: grid; gap: 1.5rem; max-inline-size: 40rem">
        <h2 style="margin: 0"><ui-inline-edit [value]="name" [labels]="nameLabels" [required]="true" /></h2>
        <ui-inline-edit [value]="summary" [labels]="summaryLabels" [multiline]="true" />
        <ui-inline-edit value="" [labels]="summaryLabels" [multiline]="true" />
        <ui-inline-edit [value]="name" [labels]="nameLabels" [disabled]="true" />
        <div style="max-inline-size: 12rem"><ui-inline-edit [value]="name" [labels]="nameLabels" /></div>
      </div>
    `,
  }),
};

/**
 * A dataset's header, as fairdata-form edits its name and short description in place: the name
 * keeps the heading's type while it is a field, so nothing jumps.
 */
export const DatasetHeader: Story = {
  render: () => ({
    props: { name: NAME, summary: SUMMARY, nameLabels: NAME_LABELS, summaryLabels: SUMMARY_LABELS },
    moduleMetadata: { imports: [InlineEdit] },
    template: `
      <header style="max-inline-size: 40rem">
        <h1 style="margin: 0 0 0.5rem"><ui-inline-edit [(value)]="name" [labels]="nameLabels" [required]="true" [maxLength]="255" /></h1>
        <div class="field-hint"><ui-inline-edit [(value)]="summary" [labels]="summaryLabels" [multiline]="true" /></div>
      </header>
    `,
  }),
};
