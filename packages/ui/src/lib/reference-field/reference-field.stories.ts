import type { Meta, StoryObj } from '@storybook/angular';
import { Button } from '../button/button';
import { Drawer, type DrawerLabels } from '../drawer/drawer';
import { FormField } from '../form-field/form-field';
import { FormFieldControl } from '../form-field/form-field-control';
import { TextField } from '../text-field/text-field';
import {
  ReferenceField,
  type ReferenceFieldLabels,
  type ReferenceFieldRecord,
} from './reference-field';

const LABELS: ReferenceFieldLabels = {
  choose: 'Choose publisher',
  change: 'Change publisher',
  create: 'Create new publisher',
  add: 'Add publisher',
  search: 'Search publishers',
  searchPlaceholder: 'Search…',
  results: 'Publishers',
  noMatches: 'No matches.',
  open: 'Open',
  remove: 'Remove',
};

const DISTRIBUTION_LABELS: ReferenceFieldLabels = {
  choose: 'Choose distribution',
  change: 'Change distribution',
  create: 'Create new distribution',
  add: 'Add distribution',
  search: 'Search distributions',
  searchPlaceholder: 'Search…',
  results: 'Distributions',
  noMatches: 'No matches.',
  open: 'Open',
  remove: 'Remove',
};

const DRAWER_LABELS: DrawerLabels = { close: 'Close', loading: 'Loading…' };

/** Fictional publishers, as a catalogue's own records would list them. */
const PUBLISHERS: readonly ReferenceFieldRecord[] = [
  { id: 'pub-radboudumc', name: 'Radboud university medical center', summary: 'ROR 05wg1m734' },
  { id: 'pub-umcu', name: 'University Medical Center Utrecht', summary: 'ROR 0575yy874' },
  { id: 'pub-lumc', name: 'Leiden University Medical Center', summary: 'ROR 05xvt9f17' },
  { id: 'pub-rivm', name: 'National Institute for Public Health and the Environment' },
  { id: 'pub-iknl', name: 'Netherlands Comprehensive Cancer Organisation', summary: 'IKNL' },
];

const DISTRIBUTIONS: readonly ReferenceFieldRecord[] = [
  { id: 'dist-csv', name: 'Cohort baseline (CSV)', summary: 'text/csv · 2.4 MB' },
  { id: 'dist-fhir', name: 'FHIR export', summary: 'application/fhir+json · 18 MB' },
  { id: 'dist-omop', name: 'OMOP CDM v5.4 tables', summary: 'Via the secure research environment' },
];

type Records = readonly ReferenceFieldRecord[];

/** The story's stand-ins for what an app does with the field's events. */
const HELPERS = {
  matching: (records: Records, query: string): Records => {
    const needle = query.trim().toLowerCase();
    return records.filter((record) => record.name.toLowerCase().includes(needle));
  },
  byId: (records: Records, id: string): Records => records.filter((record) => record.id === id),
  without: (records: Records, id: string): Records => records.filter((record) => record.id !== id),
  notIn: (records: Records, linked: Records): Records =>
    records.filter((record) => !linked.some((each) => each.id === record.id)),
  /** Saves the drawer's draft: renames the record edited, or adds a new one and links it. */
  save: (
    all: Records,
    linked: Records,
    editing: ReferenceFieldRecord | null,
    name: string,
    nextId: number,
  ): { all: Records; values: Records } => {
    if (editing) {
      const rename = (record: ReferenceFieldRecord): ReferenceFieldRecord =>
        record.id === editing.id ? { ...record, name } : record;
      return { all: all.map(rename), values: linked.map(rename) };
    }
    const created = { id: `dist-new-${nextId}`, name };
    return { all: [...all, created], values: [...linked, created] };
  },
};

interface ReferenceFieldStoryArgs {
  multiple: boolean;
  canChoose: boolean;
  canCreate: boolean;
  disabled: boolean;
  required: boolean;
  error: string;
  hint: string;
}

const meta: Meta<ReferenceFieldStoryArgs> = {
  title: 'ReferenceField',
  args: {
    multiple: false,
    canChoose: true,
    canCreate: true,
    disabled: false,
    required: true,
    error: '',
    hint: 'The organisation responsible for making the dataset available.',
  },
  render: (args) => ({
    props: {
      ...args,
      labels: LABELS,
      values: [PUBLISHERS[0]],
      choices: PUBLISHERS,
      publishers: PUBLISHERS,
      ...HELPERS,
    },
    moduleMetadata: { imports: [ReferenceField] },
    template: `
      <div style="max-inline-size: 36rem; min-block-size: 24rem">
        <ui-reference-field
          label="Publisher"
          [labels]="labels"
          [hint]="hint || null"
          [error]="error || null"
          [required]="required"
          [multiple]="multiple"
          [canChoose]="canChoose"
          [canCreate]="canCreate"
          [disabled]="disabled"
          [values]="values"
          [choices]="choices"
          (searchChange)="choices = matching(publishers, $event)"
          (choose)="values = multiple ? values.concat(byId(publishers, $event)) : byId(publishers, $event)"
          (remove)="values = without(values, $event)"
        />
      </div>
    `,
  }),
};
export default meta;

type Story = StoryObj<ReferenceFieldStoryArgs>;

/** Choose a publisher, change it, remove it. Toggle `multiple` to link several. */
export const Playground: Story = {};

/**
 * Every state together: empty, empty with nothing to choose, one record linked, several, read-only,
 * with an error, and in a narrow column.
 */
export const AllStates: Story = {
  render: () => ({
    props: {
      labels: LABELS,
      distributionLabels: DISTRIBUTION_LABELS,
      one: [PUBLISHERS[0]],
      several: DISTRIBUTIONS,
      long: [PUBLISHERS[3]],
    },
    moduleMetadata: { imports: [ReferenceField] },
    template: `
      <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr)); gap: 2rem">
        <ui-reference-field label="Publisher (empty)" [labels]="labels" />
        <ui-reference-field label="Publisher (nothing to choose yet)" [labels]="labels" [canChoose]="false" />
        <ui-reference-field label="Publisher (linked)" [labels]="labels" [values]="one" [required]="true" />
        <ui-reference-field
          label="Distributions (several)"
          hint="Each way the data can be obtained."
          [labels]="distributionLabels"
          [multiple]="true"
          [values]="several"
        />
        <ui-reference-field label="Publisher (read-only)" [labels]="labels" [values]="one" [disabled]="true" />
        <ui-reference-field
          label="Publisher (error)"
          [labels]="labels"
          [required]="true"
          error="Choose the organisation that publishes the dataset."
        />
        <div style="max-inline-size: 14rem">
          <ui-reference-field label="Publisher (narrow)" [labels]="labels" [values]="long" [multiple]="true" />
        </div>
      </div>
    `,
  }),
};

/**
 * The whole choose-or-create flow: choose an existing distribution, open one to edit it in a
 * drawer, or create a new one there; it is linked once it is saved.
 */
export const ChooseOrCreate: Story = {
  render: () => ({
    props: {
      labels: DISTRIBUTION_LABELS,
      drawerLabels: DRAWER_LABELS,
      all: [...DISTRIBUTIONS],
      values: [DISTRIBUTIONS[0]],
      choices: [...DISTRIBUTIONS],
      ...HELPERS,
      drawerOpen: false,
      editing: null as ReferenceFieldRecord | null,
      draftName: '',
      nextId: 1,
      saved: null as { all: Records; values: Records } | null,
    },
    moduleMetadata: {
      imports: [ReferenceField, Drawer, Button, FormField, FormFieldControl, TextField],
    },
    template: `
      <div style="max-inline-size: 36rem; min-block-size: 24rem">
        <ui-reference-field
          label="Distributions"
          hint="Each way the data can be obtained."
          [labels]="labels"
          [multiple]="true"
          [values]="values"
          [choices]="choices"
          (searchChange)="choices = notIn(matching(all, $event), values)"
          (choose)="values = values.concat(byId(all, $event))"
          (remove)="values = without(values, $event)"
          (edit)="editing = byId(all, $event)[0] ?? null; draftName = editing?.name ?? ''; drawerOpen = true"
          (create)="editing = null; draftName = ''; drawerOpen = true"
        />
      </div>
      <ui-drawer
        [heading]="editing ? 'Edit distribution' : 'New distribution'"
        [labels]="drawerLabels"
        [(open)]="drawerOpen"
      >
        <ui-form-field label="Title" [required]="true">
          <input uiTextField uiFormFieldControl type="text" [value]="draftName" (input)="draftName = $any($event.target).value" />
        </ui-form-field>
        <button uiDrawerFooter uiButton variant="outline" type="button" (click)="drawerOpen = false">Cancel</button>
        <button
          uiDrawerFooter
          uiButton
          type="button"
          [disabled]="!draftName.trim()"
          (click)="
            saved = save(all, values, editing, draftName, nextId);
            all = saved.all;
            values = saved.values;
            nextId = nextId + 1;
            drawerOpen = false
          "
        >
          Save
        </button>
      </ui-drawer>
    `,
  }),
};
