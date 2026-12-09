import { computed, signal } from '@angular/core';
import type { Meta, StoryObj } from '@storybook/angular';
import { FieldShell, type FieldShellLabels } from '../field-shell/field-shell';
import { TextField } from '../text-field/text-field';
import {
  type CatalogDatasetChoice,
  type CatalogDatasetRow,
  CatalogDatasets,
  type CatalogDatasetsLabels,
} from './catalog-datasets';

const LABELS: CatalogDatasetsLabels = {
  placeholder: 'The datasets in this catalog',
  open: (name) => `Open ${name}`,
  remove: (name) => `Remove ${name}`,
  locked: 'In the Metadata Point',
  choose: 'Choose dataset',
  search: 'Search datasets',
  searchPlaceholder: 'Search…',
  noMatches: 'No matches.',
};
const SHELL_LABELS: FieldShellLabels = { required: 'Required', recommended: 'Recommended' };

const ROWS: CatalogDatasetRow[] = [
  { id: 'hf', name: 'Heart failure cohort 2019-2024', href: '#hf', locked: false },
  {
    id: 'll',
    name: 'Lifelines biobank: blood samples and questionnaires',
    href: '#ll',
    locked: true,
  },
  { id: 'icu', name: 'COVID-19 ICU admissions in the Netherlands', href: '#icu', locked: false },
];

const CANDIDATES: CatalogDatasetChoice[] = [
  { id: 'rd', name: 'Rare disease registry for metabolic disorders' },
  { id: 'onc', name: 'Paediatric oncology imaging archive' },
  { id: 'diab', name: 'Type 2 diabetes primary care records' },
  { id: 'gen', name: 'Whole-genome sequencing of a population cohort' },
  { id: 'stroke', name: 'Stroke rehabilitation outcomes' },
];

const MANY_ROWS: CatalogDatasetRow[] = Array.from({ length: 8 }, (_, i) => ({
  id: `m${i}`,
  name: `Regional health monitor ${2017 + i}: self-reported health and lifestyle`,
  href: `#m${i}`,
  locked: i % 3 === 0,
}));

interface CatalogDatasetsStoryArgs {
  placeholder: boolean;
  canChoose: boolean;
  disabled: boolean;
}

const meta: Meta<CatalogDatasetsStoryArgs> = {
  title: 'CatalogDatasets',
  args: { placeholder: false, canChoose: true, disabled: false },
  render: (args) => ({
    props: { ...args, labels: LABELS, shellLabels: SHELL_LABELS, rows: ROWS, choices: CANDIDATES },
    moduleMetadata: { imports: [CatalogDatasets, FieldShell, TextField] },
    template: `
      <div style="max-width: 36rem">
        <ui-field-shell label="Datasets" [group]="true" [labels]="shellLabels">
          <ui-catalog-datasets [rows]="rows" [choices]="choices" [canChoose]="canChoose"
            [placeholder]="placeholder" [disabled]="disabled" [labels]="labels" />
        </ui-field-shell>
      </div>
    `,
  }),
};
export default meta;

type Story = StoryObj<CatalogDatasetsStoryArgs>;

export const Playground: Story = {};

/**
 * Before the catalog exists, empty, a few datasets (one published in the Metadata Point, so locked), many,
 * nothing left to choose, disabled, and a narrow column where long names wrap.
 */
export const AllStates: Story = {
  render: () => ({
    props: {
      labels: LABELS,
      shellLabels: SHELL_LABELS,
      rows: ROWS,
      many: MANY_ROWS,
      choices: CANDIDATES,
    },
    moduleMetadata: { imports: [CatalogDatasets, FieldShell, TextField] },
    template: `
      <div class="form-stack" style="max-width: 36rem">
        <ui-field-shell label="Before the catalog is saved" [group]="true" [labels]="shellLabels">
          <ui-catalog-datasets [placeholder]="true" [labels]="labels" />
        </ui-field-shell>
        <ui-field-shell label="No datasets yet" [group]="true" [labels]="shellLabels">
          <ui-catalog-datasets [rows]="[]" [choices]="choices" [labels]="labels" />
        </ui-field-shell>
        <ui-field-shell label="Datasets" [group]="true" [labels]="shellLabels"
          hint="The dataset descriptions in this catalog.">
          <ui-catalog-datasets [rows]="rows" [choices]="choices" [labels]="labels">
            <input uiCatalogDatasetsEntry uiTextField type="url" style="inline-size: 100%"
              placeholder="The URL of a dataset outside this tool" aria-label="Dataset URL" />
          </ui-catalog-datasets>
        </ui-field-shell>
        <ui-field-shell label="Many datasets" [group]="true" [labels]="shellLabels">
          <ui-catalog-datasets [rows]="many" [choices]="choices" [labels]="labels" />
        </ui-field-shell>
        <ui-field-shell label="Nothing left to choose" [group]="true" [labels]="shellLabels">
          <ui-catalog-datasets [rows]="rows" [canChoose]="false" [labels]="labels" />
        </ui-field-shell>
        <ui-field-shell label="Disabled" [group]="true" [labels]="shellLabels">
          <ui-catalog-datasets [rows]="rows" [choices]="choices" [disabled]="true" [labels]="labels" />
        </ui-field-shell>
        <div style="max-width: 18rem">
          <ui-field-shell label="Narrow column" [group]="true" [labels]="shellLabels">
            <ui-catalog-datasets [rows]="rows" [choices]="choices" [labels]="labels" />
          </ui-field-shell>
        </div>
      </div>
    `,
  }),
};

/**
 * Choose a dataset to take it into the catalog, remove one to take it out; the search filters the
 * candidates as you type. The story stands in for the consumer that keeps the list and searches.
 */
export const Choosing: Story = {
  render: () => {
    const rows = signal<readonly CatalogDatasetRow[]>(ROWS);
    const query = signal('');
    const choices = computed(() => {
      const taken = new Set(rows().map((row) => row.id));
      const needle = query().trim().toLowerCase();
      return CANDIDATES.filter(
        (choice) => !taken.has(choice.id) && choice.name.toLowerCase().includes(needle),
      );
    });
    const canChoose = computed(() =>
      CANDIDATES.some((choice) => !rows().some((row) => row.id === choice.id)),
    );
    return {
      props: {
        labels: LABELS,
        shellLabels: SHELL_LABELS,
        rows,
        choices,
        canChoose,
        onSearch: (q: string) => query.set(q),
        onChoose: (choice: CatalogDatasetChoice) =>
          rows.update((list) => [
            ...list,
            { id: choice.id, name: choice.name, href: `#${choice.id}`, locked: false },
          ]),
        onRemove: (row: CatalogDatasetRow) =>
          rows.update((list) => list.filter((each) => each.id !== row.id)),
      },
      moduleMetadata: { imports: [CatalogDatasets, FieldShell] },
      template: `
        <div style="max-width: 36rem; min-height: 24rem">
          <ui-field-shell label="Datasets" [group]="true" [labels]="shellLabels"
            hint="The dataset descriptions in this catalog.">
            <ui-catalog-datasets [rows]="rows()" [choices]="choices()" [canChoose]="canChoose()"
              [labels]="labels" (searchChange)="onSearch($event)" (choose)="onChoose($event)"
              (remove)="onRemove($event)" />
          </ui-field-shell>
        </div>
      `,
    };
  },
};
