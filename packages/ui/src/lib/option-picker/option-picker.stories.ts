import type { Meta, StoryObj } from '@storybook/angular';
import { signal } from '@angular/core';
import { type TreeNode, UNLOADED } from '../option-tree/option-tree';
import { OptionPicker, type OptionPickerLabels } from './option-picker';
import { filterOptions } from './option-filter';
import type { PickerOption } from './picker-option';
import { type PresentationMode, presentationMode } from './presentation-mode';
// Fake but realistic Health-RI metadata for the stories: EU authority tables and DPV-style
// purposes. Labels and definitions are written for the stories, not copied from the sources.

const LABELS: OptionPickerLabels = {
  placeholder: 'Choose or type to filter…',
  searchPlaceholder: 'Type to search…',
  iriPlaceholder: 'Search or enter IRI',
  noMatches: 'No matches.',
  searching: 'Searching…',
  clearChoice: 'Clear choice',
  browse: 'Browse',
  remove: 'Remove',
  iri: 'IRI',
  deprecated: 'withdrawn',
  loading: 'Loading…',
  chosen: 'chosen',
  empty: 'Nothing to choose here.',
};

const EU = 'http://publications.europa.eu/resource/authority';

function eu(table: string, code: string, label: string, group?: string): PickerOption {
  return { key: `${EU}/${table}/${code}`, label, description: code, group };
}

/** Three options: a `list` of radios. */
const ACCESS_RIGHTS: readonly PickerOption[] = [
  eu('access-right', 'PUBLIC', 'Public'),
  eu('access-right', 'RESTRICTED', 'Restricted'),
  eu('access-right', 'NON_PUBLIC', 'Non-public'),
];

const DPV = 'https://w3id.org/dpv/legal/eu/gdpr#';

/** Six options with a definition each: a `list` of checkboxes. */
const LEGAL_BASES: readonly PickerOption[] = [
  { key: `${DPV}A6-1-a`, label: 'Consent', description: 'The data subject agreed to it.' },
  { key: `${DPV}A6-1-b`, label: 'Contract', description: 'Needed to perform a contract.' },
  { key: `${DPV}A6-1-c`, label: 'Legal obligation', description: 'Required by law.' },
  { key: `${DPV}A6-1-d`, label: 'Vital interest', description: 'To protect someone’s life.' },
  { key: `${DPV}A6-1-e`, label: 'Public task', description: 'A task in the public interest.' },
  {
    key: `${DPV}A6-1-f`,
    label: 'Legitimate interest',
    description:
      'Necessary for a legitimate interest that the data subject’s rights do not override.',
  },
];

/** The EU data themes: a `dropdown`. */
const DATA_THEMES: readonly PickerOption[] = [
  eu('data-theme', 'AGRI', 'Agriculture, fisheries, forestry and food'),
  eu('data-theme', 'ECON', 'Economy and finance'),
  eu('data-theme', 'EDUC', 'Education, culture and sport'),
  eu('data-theme', 'ENER', 'Energy'),
  eu('data-theme', 'ENVI', 'Environment'),
  eu('data-theme', 'GOVE', 'Government and public sector'),
  eu('data-theme', 'HEAL', 'Health'),
  eu('data-theme', 'INTR', 'International issues'),
  eu('data-theme', 'JUST', 'Justice, legal system and public safety'),
  eu('data-theme', 'REGI', 'Regions and cities'),
  eu('data-theme', 'SOCI', 'Population and society'),
  eu('data-theme', 'TECH', 'Science and technology'),
  eu('data-theme', 'TRAN', 'Transport'),
];

const HEALTH = DATA_THEMES[6];
const SCIENCE = DATA_THEMES[11];
const SOCIETY = DATA_THEMES[10];

/** Geographical coverage from two vocabularies: a grouped `dropdown`. */
const PLACES: readonly PickerOption[] = [
  eu('country', 'NLD', 'Netherlands', 'Countries'),
  eu('country', 'BEL', 'Belgium', 'Countries'),
  eu('country', 'DEU', 'Germany', 'Countries'),
  eu('country', 'LUX', 'Luxembourg', 'Countries'),
  eu('place', 'NLD_AMS', 'Amsterdam', 'Places'),
  eu('place', 'NLD_UTC', 'Utrecht', 'Places'),
  eu('place', 'NLD_GRQ', 'Groningen', 'Places'),
  eu('place', 'NLD_MST', 'Maastricht', 'Places'),
];

const LANGUAGE_NAMES: readonly [string, string][] = [
  ['BUL', 'Bulgarian'],
  ['CES', 'Czech'],
  ['DAN', 'Danish'],
  ['DEU', 'German'],
  ['ELL', 'Greek'],
  ['ENG', 'English'],
  ['EST', 'Estonian'],
  ['FIN', 'Finnish'],
  ['FRA', 'French'],
  ['FRY', 'Western Frisian'],
  ['GLE', 'Irish'],
  ['HRV', 'Croatian'],
  ['HUN', 'Hungarian'],
  ['ITA', 'Italian'],
  ['LAV', 'Latvian'],
  ['LIM', 'Limburgish'],
  ['LIT', 'Lithuanian'],
  ['MLT', 'Maltese'],
  ['NLD', 'Dutch'],
  ['PAP', 'Papiamento'],
  ['POL', 'Polish'],
  ['POR', 'Portuguese'],
  ['RON', 'Romanian'],
  ['SLK', 'Slovak'],
  ['SLV', 'Slovenian'],
  ['SPA', 'Spanish'],
  ['SWE', 'Swedish'],
  ['TUR', 'Turkish'],
  ['ARA', 'Arabic'],
  ['ZHO', 'Chinese'],
];

/** The EU language table (8,000 concepts in reality): a `search`. */
const LANGUAGES: readonly PickerOption[] = LANGUAGE_NAMES.map(([code, label]) =>
  eu('language', code, label),
);

const DUTCH = LANGUAGES[18];
const ENGLISH = LANGUAGES[5];

/** A withdrawn value still stored in an answer. */
const WITHDRAWN: PickerOption = {
  ...eu('language', 'MOL', 'Moldavian'),
  deprecated: true,
};

/** A typed IRI no vocabulary holds. */
const TYPED_IRI: PickerOption = {
  key: 'https://w3id.org/example/purpose/RareDiseaseRegistry',
  label: 'https://w3id.org/example/purpose/RareDiseaseRegistry',
  free: true,
};

const PURPOSE = 'https://w3id.org/dpv#';

function purpose(name: string, label: string, description: string): PickerOption {
  return { key: `${PURPOSE}${name}`, label, description };
}

/** The branches the browse story loads lazily, by parent key. */
const PURPOSE_BRANCHES = new Map<string, readonly TreeNode[]>([
  [
    `${PURPOSE}ServiceProvision`,
    [
      { option: purpose('CustomerCare', 'Customer care', 'Helping users of a service.') },
      {
        option: purpose(
          'ServiceOptimisation',
          'Service optimisation',
          'Making a service work better.',
        ),
      },
    ],
  ],
  [
    `${PURPOSE}EnforceSecurity`,
    [
      { option: purpose('FraudPrevention', 'Fraud prevention', 'Detecting and stopping fraud.') },
      {
        option: purpose('AccessControl', 'Access control', 'Deciding who may use what.'),
        children: UNLOADED,
      },
    ],
  ],
  [
    `${PURPOSE}AccessControl`,
    [
      {
        option: purpose(
          'IdentityVerification',
          'Identity verification',
          'Checking who someone is.',
        ),
      },
    ],
  ],
]);

/** DPV-style purposes, a real hierarchy: `browse`. Two branches load on demand. */
const PURPOSES: readonly TreeNode[] = [
  {
    option: purpose(
      'ResearchAndDevelopment',
      'Research and development',
      'Creating new knowledge, methods or products.',
    ),
    children: [
      {
        option: purpose(
          'AcademicResearch',
          'Academic research',
          'Research at universities, university medical centres and institutes.',
        ),
      },
      {
        option: purpose(
          'NonCommercialResearch',
          'Non-commercial research',
          'Research not for profit.',
        ),
      },
      {
        option: purpose(
          'CommercialResearch',
          'Commercial research',
          'Research for a product or a service.',
        ),
      },
    ],
  },
  {
    option: purpose('ServiceProvision', 'Service provision', 'Providing a service to its users.'),
    children: UNLOADED,
  },
  {
    option: purpose('EnforceSecurity', 'Enforce security', 'Keeping systems and data secure.'),
    children: UNLOADED,
  },
  { option: purpose('PublicHealth', 'Public health', 'Protecting the health of a population.') },
];

/** The purposes as a flat list, for the search field of the browse story. */
function flatten(nodes: readonly TreeNode[]): PickerOption[] {
  return nodes.flatMap((node) => [
    node.option,
    ...flatten(Array.isArray(node.children) ? node.children : []),
  ]);
}

/** Every purpose, loaded or not, for the search field of the browse stories. */
const ALL_PURPOSES = [...flatten(PURPOSES), ...[...PURPOSE_BRANCHES.values()].flatMap(flatten)];

/**
 * A stand-in for the consumer's search: it waits until the user stops typing (250 ms, as the
 * original's `delay:250ms`), then answers after some latency. Debouncing is the consumer's job;
 * the picker has no timers.
 */
function fakeSearch(source: readonly PickerOption[]) {
  const options = signal<readonly PickerOption[]>([]);
  const loading = signal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    options,
    loading,
    run(text: string): void {
      clearTimeout(timer);
      options.set([]);
      loading.set(text.length >= 2);
      if (text.length >= 2) {
        timer = setTimeout(() => {
          options.set(filterOptions(source, text));
          loading.set(false);
        }, 650);
      }
    },
  };
}

function withChildren(
  nodes: readonly TreeNode[],
  key: string,
  children: readonly TreeNode[],
): readonly TreeNode[] {
  return nodes.map((node) =>
    node.option.key === key
      ? { ...node, children }
      : {
          ...node,
          children: Array.isArray(node.children)
            ? withChildren(node.children, key, children)
            : node.children,
        },
  );
}

/** A stand-in for the consumer loading a branch of the tree when it is first opened. */
function fakeTree() {
  const nodes = signal<readonly TreeNode[]>(PURPOSES);
  return {
    nodes,
    load(key: string): void {
      setTimeout(() => {
        nodes.update((current) => withChildren(current, key, PURPOSE_BRANCHES.get(key) ?? []));
      }, 600);
    },
  };
}

const MODES: PresentationMode[] = ['list', 'dropdown', 'search', 'browse'];

interface OptionPickerStoryArgs {
  mode: PresentationMode;
  multiple: boolean;
  freeIri: boolean;
  required: boolean;
  disabled: boolean;
  invalid: boolean;
}

/** One picker wired the way an app would: its options per mode, a search, a lazy tree. */
const meta: Meta<OptionPickerStoryArgs> = {
  title: 'OptionPicker',
  argTypes: {
    mode: { control: 'inline-radio', options: MODES },
  },
  args: {
    mode: 'dropdown',
    multiple: true,
    freeIri: false,
    required: false,
    disabled: false,
    invalid: false,
  },
  render: (args) => {
    const flat = args.mode === 'list' ? (args.multiple ? LEGAL_BASES : ACCESS_RIGHTS) : DATA_THEMES;
    return {
      props: {
        ...args,
        labels: LABELS,
        flat,
        search: fakeSearch(args.mode === 'browse' ? ALL_PURPOSES : LANGUAGES),
        tree: fakeTree(),
        selected: signal<readonly PickerOption[]>([]),
        stored: signal<readonly string[]>([]),
      },
      moduleMetadata: { imports: [OptionPicker] },
      template: `
        <div style="max-width: 32rem">
          <ui-option-picker
            [mode]="mode" [multiple]="multiple" [freeIri]="freeIri" [required]="required"
            [disabled]="disabled" [invalid]="invalid" label="Field" [labels]="labels"
            [options]="mode === 'search' || mode === 'browse' ? search.options() : flat"
            [loading]="search.loading()" [tree]="tree.nodes()"
            [selected]="selected()" (selectedChange)="selected.set($event)"
            (valueChange)="stored.set($event)" (searchChange)="search.run($event)"
            (expand)="tree.load($event)"
          />
          <p>Stored: <code>{{ stored().join(' ') || '(nothing)' }}</code></p>
        </div>
      `,
    };
  },
};
export default meta;

type Story = StoryObj<OptionPickerStoryArgs>;

/**
 * Switch the mode: a list of access rights (or legal bases, for several values), the EU data
 * themes as a dropdown, a search over languages, or a tree of purposes to browse.
 */
export const Playground: Story = {};

/** Every mode and state side by side; the listboxes open on focus or a click. */
export const AllStates: Story = {
  render: () => ({
    props: {
      labels: LABELS,
      access: ACCESS_RIGHTS,
      legal: LEGAL_BASES,
      themes: DATA_THEMES,
      places: PLACES,
      languages: LANGUAGES,
      purposes: PURPOSES,
      restricted: [ACCESS_RIGHTS[1]],
      bases: [LEGAL_BASES[0], LEGAL_BASES[4]],
      health: [HEALTH],
      withdrawn: [WITHDRAWN],
      many: DATA_THEMES.slice(0, 9),
      covered: [PLACES[0], PLACES[5]],
      flagged: [HEALTH, TYPED_IRI],
      errors: { [TYPED_IRI.key]: 'Not in any of the bound vocabularies.' },
      spoken: [DUTCH, ENGLISH, TYPED_IRI],
      researched: [flatten(PURPOSES)[1]],
      long: [DATA_THEMES[0], DATA_THEMES[8], SOCIETY, SCIENCE],
    },
    moduleMetadata: { imports: [OptionPicker] },
    template: `
      <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr)); gap: 2rem 1.5rem; align-items: start">
        <section>
          <h3>List, one value, empty</h3>
          <ui-option-picker mode="list" label="Access rights" [labels]="labels" [options]="access" />
        </section>
        <section>
          <h3>List, one value, chosen</h3>
          <ui-option-picker mode="list" label="Access rights" [labels]="labels" [options]="access" [selected]="restricted" />
        </section>
        <section>
          <h3>List, required</h3>
          <ui-option-picker mode="list" label="Access rights" [labels]="labels" [options]="access" [selected]="restricted" [required]="true" />
        </section>
        <section>
          <h3>List, several values, with definitions</h3>
          <ui-option-picker mode="list" [multiple]="true" label="Legal basis" [labels]="labels" [options]="legal" [selected]="bases" />
        </section>
        <section>
          <h3>List, disabled</h3>
          <ui-option-picker mode="list" label="Access rights" [labels]="labels" [options]="access" [selected]="restricted" [disabled]="true" />
        </section>
        <section>
          <h3>Dropdown, one value, empty</h3>
          <ui-option-picker mode="dropdown" label="Theme" [labels]="labels" [options]="themes" />
        </section>
        <section>
          <h3>Dropdown, one value, chosen</h3>
          <ui-option-picker mode="dropdown" label="Theme" [labels]="labels" [options]="themes" [selected]="health" />
        </section>
        <section>
          <h3>Dropdown, a withdrawn value</h3>
          <ui-option-picker mode="dropdown" label="Language" [labels]="labels" [options]="languages" [selected]="withdrawn" />
        </section>
        <section>
          <h3>Dropdown, many values</h3>
          <ui-option-picker mode="dropdown" [multiple]="true" label="Themes" [labels]="labels" [options]="themes" [selected]="many" />
        </section>
        <section>
          <h3>Dropdown, two vocabularies</h3>
          <ui-option-picker mode="dropdown" [multiple]="true" label="Geographical coverage" [labels]="labels" [options]="places" [selected]="covered" />
        </section>
        <section>
          <h3>Invalid, with a flagged value</h3>
          <ui-option-picker mode="dropdown" [multiple]="true" [freeIri]="true" [invalid]="true" label="Themes" [labels]="labels" [options]="themes" [selected]="flagged" [valueErrors]="errors" />
        </section>
        <section>
          <h3>Search, empty</h3>
          <ui-option-picker mode="search" [multiple]="true" label="Languages" [labels]="labels" />
        </section>
        <section>
          <h3>Search, with a typed IRI</h3>
          <ui-option-picker mode="search" [multiple]="true" [freeIri]="true" label="Languages" [labels]="labels" [selected]="spoken" />
        </section>
        <section>
          <h3>Browse</h3>
          <ui-option-picker mode="browse" [multiple]="true" label="Purposes" [labels]="labels" [tree]="purposes" [selected]="researched" />
        </section>
        <section>
          <h3>Disabled, with values</h3>
          <ui-option-picker mode="search" [multiple]="true" [disabled]="true" label="Languages" [labels]="labels" [selected]="spoken" />
        </section>
        <section style="max-width: 15rem">
          <h3>Narrow</h3>
          <ui-option-picker mode="browse" [multiple]="true" label="Themes" [labels]="labels" [options]="themes" [selected]="long" />
        </section>
      </div>
    `,
  }),
};

/**
 * Searching a large vocabulary (the EU languages; type "an" or "dutch"), as the consumer wires it:
 * a debounced search with some latency, so "Searching…" shows, and "No matches." for text nothing
 * holds. Paste an IRI (`https://w3id.org/example/x`) to store a value no vocabulary has; click its
 * chip to edit it again.
 */
export const SearchAVocabulary: Story = {
  render: () => ({
    props: {
      labels: LABELS,
      search: fakeSearch(LANGUAGES),
      selected: signal<readonly PickerOption[]>([DUTCH]),
      stored: signal<readonly string[]>([DUTCH.key]),
    },
    moduleMetadata: { imports: [OptionPicker] },
    template: `
      <div style="max-width: 32rem">
        <ui-option-picker
          mode="search" [multiple]="true" [freeIri]="true" label="Language" [labels]="labels"
          [options]="search.options()" [loading]="search.loading()"
          [selected]="selected()" (selectedChange)="selected.set($event)"
          (valueChange)="stored.set($event)" (searchChange)="search.run($event)"
        />
        <p>Stored: <code>{{ stored().join(' ') || '(nothing)' }}</code></p>
      </div>
    `,
  }),
};

/**
 * A hierarchy of purposes: Browse shows the tree, whose "Service provision" and "Enforce
 * security" branches load when first opened. Try it with the keyboard: Up/Down, Right to open or
 * step in, Left to close or step out, Enter or Space to choose. Choosing a broader purpose never
 * chooses its children.
 */
export const BrowseATree: Story = {
  render: () => ({
    props: {
      labels: LABELS,
      search: fakeSearch(ALL_PURPOSES),
      tree: fakeTree(),
      selected: signal<readonly PickerOption[]>([]),
    },
    moduleMetadata: { imports: [OptionPicker] },
    template: `
      <div style="max-width: 32rem">
        <ui-option-picker
          mode="browse" [multiple]="true" label="Purpose" [labels]="labels"
          [options]="search.options()" [loading]="search.loading()" [tree]="tree.nodes()"
          [selected]="selected()" (selectedChange)="selected.set($event)"
          (searchChange)="search.run($event)" (expand)="tree.load($event)"
        />
      </div>
    `,
  }),
};

interface ModeRuleArgs {
  count: number;
  depth: number;
  hierarchyShare: number;
  freeIri: boolean;
}

/**
 * The rule a consumer applies to choose the mode, `presentationMode()`: change the vocabulary's
 * size and shape and see which presentation it gets.
 */
export const PresentationModeRule: StoryObj<ModeRuleArgs> = {
  argTypes: {
    count: { control: { type: 'number', min: 1 } },
    depth: { control: { type: 'number', min: 1, max: 8 } },
    hierarchyShare: { control: { type: 'range', min: 0, max: 1, step: 0.05 } },
  },
  args: { count: 13, depth: 1, hierarchyShare: 0, freeIri: false },
  render: (args) => ({
    props: {
      ...args,
      mode: presentationMode(args),
    },
    template: `
      <p>
        {{ count }} options, {{ depth }} levels deep, {{ hierarchyShare * 100 }}% under a parent{{ freeIri ? ', takes a typed IRI' : '' }}:
        <strong>{{ mode }}</strong>
      </p>
    `,
  }),
};
