import type { Meta, StoryObj } from '@storybook/angular';
import { FileUpload, type UploadedFile } from './file-upload';

const PLAN: UploadedFile = { name: 'data-management-plan-v3.pdf', sizeBytes: 2_400_000 };

interface FileUploadStoryArgs {
  label: string;
  hint: string;
  error: string;
  disabled: boolean;
}

const meta: Meta<FileUploadStoryArgs> = {
  title: 'FileUpload',
  args: {
    label: 'Data management plan',
    hint: 'PDF, up to 10 MB.',
    error: '',
    disabled: false,
  },
  render: (args) => ({
    props: { ...args, hint: args.hint || null, error: args.error || null },
    moduleMetadata: { imports: [FileUpload] },
    template: `
      <ui-file-upload
        [label]="label" chooseLabel="Choose a file or drop it here" removeLabel="Remove"
        [hint]="hint" [error]="error" [disabled]="disabled" [accept]="['application/pdf']"
      />
    `,
  }),
};
export default meta;

type Story = StoryObj<FileUploadStoryArgs>;

export const Playground: Story = {};

/** Empty, with a hint, with an error, uploading, uploaded, long file name, and disabled. */
export const AllStates: Story = {
  render: () => ({
    props: {
      plan: PLAN,
      long: {
        name: 'a-very-long-file-name-that-keeps-going-and-going-and-going-v2-final-final.pdf',
        sizeBytes: 800,
      },
    },
    moduleMetadata: { imports: [FileUpload] },
    template: `
      <div style="display: flex; flex-direction: column; gap: 1.5rem; max-width: 32rem">
        <ui-file-upload label="Empty" chooseLabel="Choose a file or drop it here" removeLabel="Remove" />
        <ui-file-upload label="With a hint" hint="PDF, up to 10 MB." chooseLabel="Choose a file or drop it here" removeLabel="Remove" />
        <ui-file-upload label="With an error" error="That file is too large (max 10 MB)." chooseLabel="Choose a file or drop it here" removeLabel="Remove" />
        <ui-file-upload label="Uploading" [file]="plan" [progress]="40" chooseLabel="Choose" removeLabel="Remove" />
        <ui-file-upload label="Uploaded, size unknown" [file]="{ name: 'plan.pdf' }" chooseLabel="Choose" removeLabel="Remove" />
        <ui-file-upload label="Uploaded" [file]="plan" chooseLabel="Choose" removeLabel="Remove" />
        <ui-file-upload label="Long file name" [file]="long" chooseLabel="Choose" removeLabel="Remove" />
        <ui-file-upload label="Disabled" [disabled]="true" chooseLabel="Choose a file or drop it here" removeLabel="Remove" />
      </div>
    `,
  }),
};
