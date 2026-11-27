import { signal } from '@angular/core';
import type { Meta, StoryObj } from '@storybook/angular';
import type { PickerOption } from '../option-picker/picker-option';
import { OptionTree, type OptionTreeLabels, type TreeNode, UNLOADED } from './option-tree';

const LABELS: OptionTreeLabels = {
  loading: 'Loading…',
  chosen: 'chosen',
  empty: 'Nothing to choose here.',
};

const HVD = 'http://data.europa.eu/bna/';

function category(code: string, label: string, description?: string): PickerOption {
  return { key: `${HVD}${code}`, label, description };
}

// A fake but realistic slice of the high-value dataset categories, a real hierarchy.
const CATEGORIES: readonly TreeNode[] = [
  {
    option: category(
      'c_dd313021',
      'Earth observation and environment',
      'Geospatial data on the environment.',
    ),
    children: [
      {
        option: category('c_4ba9548e', 'Air quality', 'Measurements and models of air pollution.'),
      },
      {
        option: category('c_315692ad', 'Climate', 'Observations of the climate and its change.'),
        children: [
          { option: category('c_e3f55603', 'Temperature') },
          { option: category('c_3af3368c', 'Precipitation') },
        ],
      },
      { option: category('c_b7de66cd', 'Noise', 'Noise maps and action plans.') },
    ],
  },
  {
    option: category('c_164e0bf5', 'Meteorological', 'Weather observations and forecasts.'),
    children: UNLOADED,
  },
  {
    option: category(
      'c_e1da4e07',
      'Statistics',
      'Official statistics, including population and health.',
    ),
    children: [{ option: category('c_a49a2b7b', 'Health statistics') }],
  },
  { option: category('c_a9135398', 'Companies and company ownership') },
];

const METEOROLOGICAL: readonly TreeNode[] = [
  { option: category('c_13e3cf16', 'Observations') },
  { option: category('c_2f49bd8a', 'Forecasts') },
];

interface OptionTreeStoryArgs {
  multiple: boolean;
  disabled: boolean;
}

const meta: Meta<OptionTreeStoryArgs> = {
  title: 'OptionTree',
  args: { multiple: true, disabled: false },
  render: (args) => {
    const nodes = signal<readonly TreeNode[]>(CATEGORIES);
    const selected = signal<readonly string[]>([`${HVD}c_e3f55603`]);
    return {
      props: {
        ...args,
        labels: LABELS,
        nodes,
        selected,
        // What a consumer does with `pick`: one value replaces, several toggle.
        pick: (option: PickerOption) => {
          const keys = selected();
          if (!args.multiple) {
            selected.set([option.key]);
          } else if (keys.includes(option.key)) {
            selected.set(keys.filter((key) => key !== option.key));
          } else {
            selected.set([...keys, option.key]);
          }
        },
        // And with `expand`: load the branch, here after a delay.
        load: (key: string) => {
          setTimeout(() => {
            nodes.update((current) =>
              current.map((node) =>
                node.option.key === key ? { ...node, children: METEOROLOGICAL } : node,
              ),
            );
          }, 800);
        },
      },
      moduleMetadata: { imports: [OptionTree] },
      template: `
        <div style="max-width: 32rem">
          <ui-option-tree
            label="High-value dataset category" [labels]="labels" [multiple]="multiple" [disabled]="disabled"
            [nodes]="nodes()" [selected]="selected()" (pick)="pick($event)" (expand)="load($event)"
          />
        </div>
      `,
    };
  },
};
export default meta;

type Story = StoryObj<OptionTreeStoryArgs>;

/**
 * Open "Meteorological" to see a branch load. "Climate" counts the value chosen below it while it
 * is closed. Keyboard: Up/Down, Right/Left, Home/End, Enter or Space.
 */
export const Playground: Story = {};

/** Several values, one value, read-only, a narrow column, and nothing to choose. */
export const AllStates: Story = {
  render: () => ({
    props: {
      labels: LABELS,
      nodes: CATEGORIES,
      some: [`${HVD}c_e3f55603`, `${HVD}c_a49a2b7b`, `${HVD}c_a9135398`],
      one: [`${HVD}c_4ba9548e`],
    },
    moduleMetadata: { imports: [OptionTree] },
    template: `
      <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr)); gap: 2rem 1.5rem; align-items: start">
        <section>
          <h3>Several values</h3>
          <ui-option-tree label="Several values" [labels]="labels" [nodes]="nodes" [selected]="some" [multiple]="true" />
        </section>
        <section>
          <h3>One value</h3>
          <ui-option-tree label="One value" [labels]="labels" [nodes]="nodes" [selected]="one" />
        </section>
        <section>
          <h3>Disabled</h3>
          <ui-option-tree label="Disabled" [labels]="labels" [nodes]="nodes" [selected]="some" [multiple]="true" [disabled]="true" />
        </section>
        <section style="max-width: 14rem">
          <h3>Narrow</h3>
          <ui-option-tree label="Narrow" [labels]="labels" [nodes]="nodes" [multiple]="true" />
        </section>
        <section>
          <h3>Empty</h3>
          <ui-option-tree label="Empty" [labels]="labels" [nodes]="[]" />
        </section>
      </div>
    `,
  }),
};
