import type { Meta, StoryObj } from '@storybook/angular';
import type { PickerOption } from '../option-picker/picker-option';
import { OptionChip, type OptionChipLabels } from './option-chip';

const LABELS: OptionChipLabels = { remove: 'Remove', iri: 'IRI', deprecated: 'withdrawn' };

const EU = 'http://publications.europa.eu/resource/authority';

const HEALTH: PickerOption = { key: `${EU}/data-theme/HEAL`, label: 'Health', description: 'HEAL' };
const UTRECHT: PickerOption = {
  key: `${EU}/place/NLD_UTC`,
  label: 'Utrecht',
  description: 'NLD_UTC',
  group: 'Places',
};
const MOLDAVIAN: PickerOption = {
  key: `${EU}/language/MOL`,
  label: 'Moldavian',
  description: 'MOL',
  deprecated: true,
};
const TYPED: PickerOption = {
  key: 'https://w3id.org/example/purpose/RareDiseaseRegistry',
  label: 'https://w3id.org/example/purpose/RareDiseaseRegistry',
  free: true,
};
const LONG: PickerOption = {
  key: `${EU}/data-theme/JUST`,
  label: 'Justice, legal system and public safety, and a label that keeps going',
  group: 'EU data themes',
};

interface OptionChipStoryArgs {
  label: string;
  group: string;
  deprecated: boolean;
  free: boolean;
  removable: boolean;
  editing: boolean;
  error: string;
}

const meta: Meta<OptionChipStoryArgs> = {
  title: 'OptionChip',
  args: {
    label: 'Netherlands',
    group: 'Countries',
    deprecated: false,
    free: false,
    removable: true,
    editing: false,
    error: '',
  },
  render: (args) => ({
    props: {
      option: {
        key: `${EU}/country/NLD`,
        label: args.label,
        description: 'NLD',
        group: args.group || undefined,
        deprecated: args.deprecated,
        free: args.free,
      },
      labels: LABELS,
      removable: args.removable,
      editing: args.editing,
      error: args.error || null,
    },
    moduleMetadata: { imports: [OptionChip] },
    template: `
      <ui-option-chip
        [option]="option" [labels]="labels" [removable]="removable" [editing]="editing" [error]="error"
      />
    `,
  }),
};
export default meta;

type Story = StoryObj<OptionChipStoryArgs>;

export const Playground: Story = {};

/**
 * One vocabulary (no source tag), several (the vocabulary as a tag), withdrawn, a typed IRI and
 * the same being edited, flagged by validation, read-only, and a long label in a narrow column.
 */
export const AllStates: Story = {
  render: () => ({
    props: {
      labels: LABELS,
      health: HEALTH,
      utrecht: UTRECHT,
      moldavian: MOLDAVIAN,
      typed: TYPED,
      long: LONG,
    },
    moduleMetadata: { imports: [OptionChip] },
    template: `
      <div style="display: flex; flex-wrap: wrap; gap: 0.375rem; max-width: 40rem">
        <ui-option-chip [option]="health" [labels]="labels" />
        <ui-option-chip [option]="utrecht" [labels]="labels" />
        <ui-option-chip [option]="moldavian" [labels]="labels" />
        <ui-option-chip [option]="typed" [labels]="labels" />
        <ui-option-chip [option]="typed" [labels]="labels" [editing]="true" />
        <ui-option-chip [option]="typed" [labels]="labels" error="Not in any of the bound vocabularies." />
        <ui-option-chip [option]="health" [labels]="labels" [removable]="false" />
      </div>
      <div style="max-width: 16rem; margin-top: 1.5rem">
        <ui-option-chip [option]="long" [labels]="labels" />
      </div>
    `,
  }),
};
