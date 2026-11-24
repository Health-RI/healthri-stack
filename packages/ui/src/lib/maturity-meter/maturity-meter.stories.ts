import type { Meta, StoryObj } from '@storybook/angular';
import {
  type MaturityCategory,
  type MaturityCategoryCount,
  MaturityMeter,
  type MaturityMeterLabels,
  type MaturityMeterLayout,
} from './maturity-meter';

const LAYOUTS: MaturityMeterLayout[] = ['auto', 'full', 'compact'];

const LABELS: MaturityMeterLabels = {
  heading: 'Maturity',
  toggles: 'Show open fields',
  open: 'open',
  categories: { mandatory: 'Mandatory', recommended: 'Recommended', optional: 'Optional' },
};

/** A dataset description about halfway: most mandatory fields done, little else. */
const HALFWAY: readonly MaturityCategoryCount[] = [
  { category: 'mandatory', total: 9, open: 2 },
  { category: 'recommended', total: 12, open: 7 },
  { category: 'optional', total: 14, open: 12 },
];

interface MaturityMeterStoryArgs {
  layout: MaturityMeterLayout;
  mandatoryOpen: number;
  recommendedOpen: number;
  optionalOpen: number;
}

const meta: Meta<MaturityMeterStoryArgs> = {
  title: 'MaturityMeter',
  argTypes: {
    layout: { control: 'inline-radio', options: LAYOUTS },
    mandatoryOpen: { control: { type: 'range', min: 0, max: 9 } },
    recommendedOpen: { control: { type: 'range', min: 0, max: 12 } },
    optionalOpen: { control: { type: 'range', min: 0, max: 14 } },
  },
  args: { layout: 'full', mandatoryOpen: 2, recommendedOpen: 7, optionalOpen: 12 },
  render: (args) => ({
    props: {
      layout: args.layout,
      labels: LABELS,
      categories: [
        { category: 'mandatory', total: 9, open: args.mandatoryOpen },
        { category: 'recommended', total: 12, open: args.recommendedOpen },
        { category: 'optional', total: 14, open: args.optionalOpen },
      ],
    },
    moduleMetadata: { imports: [MaturityMeter] },
    template: `
      <div style="max-inline-size: 18rem">
        <ui-maturity-meter [categories]="categories" [labels]="labels" [layout]="layout" />
      </div>
    `,
  }),
};
export default meta;

type Story = StoryObj<MaturityMeterStoryArgs>;

export const Playground: Story = {};

/**
 * Both layouts, a new form, a finished one, one without recommended fields, every category shown,
 * and a narrow column. `auto` (the default) is compact below the wide breakpoint and full above it.
 */
export const AllStates: Story = {
  render: () => ({
    props: {
      labels: LABELS,
      halfway: HALFWAY,
      fresh: HALFWAY.map((count) => ({ ...count, open: count.total })),
      done: HALFWAY.map((count) => ({ ...count, open: 0 })),
      noRecommended: [
        { category: 'mandatory', total: 4, open: 1 },
        { category: 'optional', total: 3, open: 3 },
      ],
      everything: ['mandatory', 'recommended', 'optional'] as MaturityCategory[],
    },
    moduleMetadata: { imports: [MaturityMeter] },
    template: `
      <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); gap: 1.5rem 2rem">
        <section>
          <h3>Full, halfway</h3>
          <ui-maturity-meter layout="full" [categories]="halfway" [labels]="labels" />
        </section>
        <section>
          <h3>Full, a new form</h3>
          <ui-maturity-meter layout="full" [categories]="fresh" [labels]="labels" />
        </section>
        <section>
          <h3>Full, finished</h3>
          <ui-maturity-meter layout="full" [categories]="done" [labels]="labels" />
        </section>
        <section>
          <h3>Full, no recommended fields</h3>
          <ui-maturity-meter layout="full" [categories]="noRecommended" [labels]="labels" />
        </section>
        <section>
          <h3>Full, every category shown</h3>
          <ui-maturity-meter layout="full" [categories]="halfway" [labels]="labels" [shown]="everything" />
        </section>
        <section style="max-inline-size: 10rem">
          <h3>Full, narrow column</h3>
          <ui-maturity-meter layout="full" [categories]="halfway" [labels]="labels" />
        </section>
        <section>
          <h3>Compact</h3>
          <ui-maturity-meter layout="compact" [categories]="halfway" [labels]="labels" [shown]="['mandatory']" />
        </section>
        <section>
          <h3>Auto (resize the window)</h3>
          <ui-maturity-meter [categories]="halfway" [labels]="labels" />
        </section>
      </div>
    `,
  }),
};

/** Press the toggles: the consumer gets the shown categories back, here printed under the meter. */
export const Toggling: Story = {
  render: () => ({
    props: { labels: LABELS, categories: HALFWAY, shown: [] as MaturityCategory[] },
    moduleMetadata: { imports: [MaturityMeter] },
    template: `
      <div style="max-inline-size: 18rem">
        <ui-maturity-meter layout="full" [categories]="categories" [labels]="labels" [(shown)]="shown" />
        <p>Shown: {{ shown.length ? shown.join(', ') : 'none' }}</p>
      </div>
    `,
  }),
};
