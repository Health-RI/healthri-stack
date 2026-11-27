import type { Meta, StoryObj } from '@storybook/angular';
import { FormField } from '../form-field/form-field';
import { FormFieldControl } from '../form-field/form-field-control';
import {
  type MaturityCategory,
  type MaturityCategoryCount,
  MaturityMeter,
  type MaturityMeterLabels,
} from '../maturity-meter/maturity-meter';
import { TextField } from '../text-field/text-field';
import {
  SectionIndex,
  type SectionIndexLabels,
  type SectionIndexLayout,
  type SectionIndexSection,
} from './section-index';

const LAYOUTS: SectionIndexLayout[] = ['auto', 'sidebar', 'dropdown'];
const CATEGORIES: MaturityCategory[] = ['mandatory', 'recommended', 'optional'];

const LABELS: SectionIndexLabels = {
  navigation: 'Form sections',
  toggle: 'Section',
  invalid: 'Invalid fields:',
  open: {
    mandatory: 'Open mandatory fields:',
    recommended: 'Open recommended fields:',
    optional: 'Open optional fields:',
  },
};

const METER_LABELS: MaturityMeterLabels = {
  heading: 'Maturity',
  toggles: 'Show open fields',
  open: 'open',
  categories: { mandatory: 'Mandatory', recommended: 'Recommended', optional: 'Optional' },
};

const METER: readonly MaturityCategoryCount[] = [
  { category: 'mandatory', total: 9, open: 3 },
  { category: 'recommended', total: 12, open: 7 },
  { category: 'optional', total: 14, open: 12 },
];

/** A Health-RI dataset description's sections, with the counts a half-filled form has. */
function datasetSections(prefix: string): SectionIndexSection[] {
  return [
    { id: `${prefix}-general`, title: 'General', invalid: 1, open: { mandatory: 1 } },
    { id: `${prefix}-coverage`, title: 'Coverage', open: { recommended: 3, optional: 2 } },
    { id: `${prefix}-access`, title: 'Access and use', invalid: 2, open: { mandatory: 2 } },
    { id: `${prefix}-distributions`, title: 'Distributions', open: { recommended: 2 } },
    { id: `${prefix}-provenance`, title: 'Provenance', open: { optional: 6 } },
    { id: `${prefix}-quality`, title: 'Quality and conformance', open: { optional: 4 } },
  ];
}

/** Fields of each section, to give the page something to scroll through. */
const FIELDS: Record<string, string[]> = {
  General: ['Title', 'Description', 'Keywords', 'Theme'],
  Coverage: ['Temporal coverage start', 'Temporal coverage end', 'Spatial coverage', 'Population'],
  'Access and use': ['Access rights', 'Contact point', 'Publisher', 'Licence'],
  Distributions: ['Access URL', 'Media type', 'Byte size'],
  Provenance: ['Creator', 'Issued', 'Modified', 'Version notes'],
  'Quality and conformance': ['Conforms to', 'Quality annotation', 'Frequency'],
};

/** The form beside its index, as a page lays it out: the index above it, or beside it when wide. */
const PAGE = `
  <div class="story-page" style="display: grid; gap: 1rem; grid-template-columns: minmax(0, 1fr)">
    <style>
      @media (width >= 60rem) {
        .story-page { grid-template-columns: minmax(0, 3fr) minmax(12rem, 1fr) !important; }
        .story-page > ui-section-index { order: 2; align-self: start; }
      }
      .story-page section { scroll-margin-block-start: 4rem; }
    </style>
    <ui-section-index
      [sections]="sections"
      [labels]="labels"
      [layout]="layout"
      [shownCategories]="shown"
      [(active)]="active"
    >
      <ui-maturity-meter [categories]="meter" [labels]="meterLabels" [(shown)]="shown" />
    </ui-section-index>
    <div style="display: flex; flex-direction: column; gap: 2rem">
      @for (section of sections; track section.id) {
        <section [id]="section.id" tabindex="-1" style="display: flex; flex-direction: column; gap: 1rem">
          <h2 style="margin: 0">{{ section.title }}</h2>
          @for (field of fields[section.title]; track field) {
            <ui-form-field [label]="field">
              <input uiTextField uiFormFieldControl type="text" />
            </ui-form-field>
          }
        </section>
      }
    </div>
  </div>
`;

interface SectionIndexStoryArgs {
  layout: SectionIndexLayout;
  shown: MaturityCategory[];
}

const meta: Meta<SectionIndexStoryArgs> = {
  title: 'SectionIndex',
  argTypes: {
    layout: { control: 'inline-radio', options: LAYOUTS },
    shown: { control: 'check', options: CATEGORIES },
  },
  args: { layout: 'auto', shown: [] },
  render: (args) => ({
    props: {
      ...args,
      labels: LABELS,
      meterLabels: METER_LABELS,
      meter: METER,
      sections: datasetSections('playground'),
      fields: FIELDS,
      active: null,
    },
    moduleMetadata: {
      imports: [SectionIndex, MaturityMeter, FormField, FormFieldControl, TextField],
    },
    template: PAGE,
  }),
};
export default meta;

type Story = StoryObj<SectionIndexStoryArgs>;

/** Scroll the page: the section in view is highlighted. Click one to jump to it. */
export const Playground: Story = {};

/**
 * Every state side by side: the sidebar with nothing wrong, with invalid fields (one of them the
 * section in view), with open-field chips shown, a long title in a narrow column, and the dropdown
 * (press it to open the list). Without sections the index renders nothing.
 */
export const AllStates: Story = {
  render: () => {
    const clean = datasetSections('clean').map((section) => ({ ...section, invalid: 0 }));
    return {
      props: {
        labels: LABELS,
        clean,
        errors: datasetSections('errors'),
        long: [
          ...datasetSections('long').slice(0, 2),
          {
            id: 'long-extra',
            title: 'Information about the legal basis for processing personal data',
            invalid: 3,
          },
        ],
        none: [] as SectionIndexSection[],
        everything: CATEGORIES,
      },
      moduleMetadata: { imports: [SectionIndex] },
      template: `
        <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); gap: 2rem">
          <section>
            <h3>Nothing wrong</h3>
            <ui-section-index layout="sidebar" [sections]="clean" [labels]="labels" active="clean-coverage" />
          </section>
          <section>
            <h3>Invalid fields</h3>
            <ui-section-index layout="sidebar" [sections]="errors" [labels]="labels" active="errors-access" />
          </section>
          <section>
            <h3>Open fields shown</h3>
            <ui-section-index
              layout="sidebar"
              [sections]="errors"
              [labels]="labels"
              [shownCategories]="everything"
              active="errors-general"
            />
          </section>
          <section style="max-inline-size: 12rem">
            <h3>Narrow column</h3>
            <ui-section-index layout="sidebar" [sections]="long" [labels]="labels" active="long-extra" />
          </section>
          <section style="min-block-size: 22rem">
            <h3>Dropdown</h3>
            <ui-section-index layout="dropdown" [sections]="errors" [labels]="labels" active="errors-coverage" />
          </section>
          <section>
            <h3>Dropdown, nothing wrong</h3>
            <ui-section-index layout="dropdown" [sections]="clean" [labels]="labels" />
          </section>
          <section>
            <h3>No sections</h3>
            <ui-section-index [sections]="none" [labels]="labels" />
            <p>(renders nothing)</p>
          </section>
        </div>
      `,
    };
  },
};

/**
 * The index as the dataset form uses it: led by the maturity meter, whose toggles show the open
 * fields per section. Scroll, click a section, toggle a category; the active section is what a page
 * would write to the URL hash.
 */
export const Scrollspy: Story = {
  render: () => ({
    props: {
      labels: LABELS,
      meterLabels: METER_LABELS,
      meter: METER,
      sections: datasetSections('spy'),
      fields: FIELDS,
      layout: 'auto' as SectionIndexLayout,
      shown: ['mandatory'] as MaturityCategory[],
      active: null as string | null,
    },
    moduleMetadata: {
      imports: [SectionIndex, MaturityMeter, FormField, FormFieldControl, TextField],
    },
    template: `
      <p style="position: sticky; inset-block-start: 0; z-index: 1; margin: 0 0 1rem; padding-block: 0.25rem; background: var(--color-surface-muted)">
        URL hash: <code>#{{ active ?? '' }}</code>
      </p>
      <div style="--section-index-top: 2rem">${PAGE}</div>
    `,
  }),
};
