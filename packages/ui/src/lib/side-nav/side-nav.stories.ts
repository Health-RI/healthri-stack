import type { Meta, StoryObj } from '@storybook/angular';
import { Button } from '../button/button';
import { SideNav, type SideNavLabels } from './side-nav';
import { SideNavBrand } from './side-nav-brand';
import { SideNavGroup } from './side-nav-group';
import { SideNavItem } from './side-nav-item';
import { SideNavLabel } from './side-nav-label';
import { SideNavToggle } from './side-nav-toggle';

const LABELS: SideNavLabels = {
  navigation: 'Main navigation',
  collapse: 'Collapse menu',
  expand: 'Expand menu',
  close: 'Close menu',
};

/** Tabler-style outline icons, as the `d` of one 24×24 path each. */
const ICON = {
  list: 'M9 6h11M9 12h11M9 18h11M5 6v.01M5 12v.01M5 18v.01',
  database:
    'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zm0 0v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6m-16 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6',
  folder: 'M5 4h4l3 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2',
  file: 'M14 3v4a1 1 0 0 0 1 1h4M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2z',
  building: 'M3 21h18M5 21V7l8-4v18M19 21V11l-6-4M9 9v.01M9 12v.01M9 15v.01M9 18v.01',
  user: 'M8 7a4 4 0 1 0 8 0 4 4 0 0 0-8 0M6 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2',
  clock: 'M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0M12 7v5l3 3',
  tag: 'M7.5 7.5m-1 0a1 1 0 1 0 2 0 1 1 0 1 0-2 0M3 6v5.2a2 2 0 0 0 .6 1.4l7.8 7.8a2 2 0 0 0 2.8 0l5.2-5.2a2 2 0 0 0 0-2.8L11.6 4.6A2 2 0 0 0 10.2 4H5a2 2 0 0 0-2 2',
  map: 'M3 7l6-3 6 3 6-3v13l-6 3-6-3-6 3V7M9 4v13M15 7v13',
  shield: 'M12 3a12 12 0 0 0 8.5 3A12 12 0 0 1 12 21 12 12 0 0 1 3.5 6 12 12 0 0 0 12 3',
  menu: 'M4 6h16M4 12h16M4 18h16',
} as const;

interface Entry {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
}

/** The main record types: what a data steward describes. */
const MAIN: Entry[] = [
  { id: 'descriptions', label: 'My descriptions', icon: ICON.list },
  { id: 'catalogs', label: 'Catalogs', icon: ICON.folder },
  { id: 'datasets', label: 'Datasets', icon: ICON.database },
  { id: 'distributions', label: 'Distributions', icon: ICON.file },
];

/** The supporting ones, edited beside a list. */
const SUPPORTING: Entry[] = [
  { id: 'agents', label: 'Agents', icon: ICON.building },
  { id: 'contact-points', label: 'Contact points', icon: ICON.user },
  { id: 'periods', label: 'Periods of time', icon: ICON.clock },
];

/** A long menu, to show that the body scrolls under a fixed header. */
const MANY: Entry[] = [
  ...SUPPORTING,
  { id: 'themes', label: 'EU data themes', icon: ICON.tag },
  { id: 'locations', label: 'Spatial coverage', icon: ICON.map },
  { id: 'licences', label: 'Licences and access rights', icon: ICON.shield },
  { id: 'checksums', label: 'Checksums', icon: ICON.file },
  { id: 'identifiers', label: 'Other identifiers', icon: ICON.tag },
  { id: 'relations', label: 'Qualified relations', icon: ICON.folder },
  { id: 'attributions', label: 'Qualified attributions', icon: ICON.user },
];

const IMPORTS = [SideNav, SideNavBrand, SideNavGroup, SideNavItem, SideNavLabel, SideNavToggle];

/**
 * One menu's markup. `labels`, `current` and `main` come from props; `state` binds `collapsed` and
 * `open` (and the template reference a toggle needs), and `supporting` names the prop listing the
 * second group.
 */
const menu = (
  state = '#nav [(collapsed)]="collapsed" [(open)]="open"',
  supporting = 'supporting',
): string => `
  <ui-side-nav [labels]="labels" ${state}>
    <a uiSideNavBrand href="#home">
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2"
           stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
        <path d="${ICON.database}" />
      </svg>
      <span uiSideNavLabel>FAIR Data Point</span>
    </a>
    <ui-side-nav-group>
      @for (entry of main; track entry.id) {
        <a uiSideNavItem [href]="'#' + entry.id"
           [attr.aria-current]="entry.id === current ? 'page' : null"
           (click)="current = entry.id">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
               stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
            <path [attr.d]="entry.icon" />
          </svg>
          <span uiSideNavLabel>{{ entry.label }}</span>
        </a>
      }
    </ui-side-nav-group>
    <ui-side-nav-group heading="Supporting">
      @for (entry of ${supporting}; track entry.id) {
        <a uiSideNavItem [href]="'#' + entry.id"
           [attr.aria-current]="entry.id === current ? 'page' : null"
           (click)="current = entry.id">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
               stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
            <path [attr.d]="entry.icon" />
          </svg>
          <span uiSideNavLabel>{{ entry.label }}</span>
        </a>
      }
    </ui-side-nav-group>
  </ui-side-nav>
`;

interface SideNavStoryArgs {
  collapsed: boolean;
  open: boolean;
  current: string;
}

const meta: Meta<SideNavStoryArgs> = {
  title: 'SideNav',
  parameters: { layout: 'fullscreen' },
  argTypes: {
    current: { control: 'select', options: [...MAIN, ...SUPPORTING].map((entry) => entry.id) },
  },
  args: { collapsed: false, open: false, current: 'datasets' },
  render: (args) => ({
    props: { ...args, labels: LABELS, main: MAIN, supporting: SUPPORTING },
    moduleMetadata: { imports: IMPORTS },
    template: `
      <div style="display: flex; min-height: 100vh">
        ${menu()}
        <main style="flex: 1; padding: 1rem">
          <p>
            Collapse the menu from its chevron on a wide screen; below the breakpoint it is an
            overlay, opened here with <code>open</code>.
          </p>
        </main>
      </div>
    `,
  }),
};
export default meta;

type Story = StoryObj<SideNavStoryArgs>;

export const Playground: Story = {};

/**
 * Expanded, collapsed to a rail, and a long menu whose body scrolls, side by side at a fixed
 * height. On a narrow screen all three are closed overlays, so nothing shows: see `Workspace`.
 */
export const AllStates: Story = {
  render: () => ({
    props: { labels: LABELS, main: MAIN, supporting: SUPPORTING, many: MANY, current: 'datasets' },
    moduleMetadata: { imports: IMPORTS },
    template: `
      <div style="display: flex; gap: 2rem; padding: 1rem; --ui-side-nav-height: 30rem">
        <div style="display: flex">
          ${menu('[collapsed]="false"')}
        </div>
        <div style="display: flex">
          ${menu('[collapsed]="true"')}
        </div>
        <div style="display: flex">
          ${menu('[collapsed]="false"', 'many')}
        </div>
      </div>
    `,
  }),
};

/**
 * The menu in a workspace: a header with the app's own menu button, which shows below the
 * breakpoint and opens the overlay (Escape, the backdrop or following a link closes it, and focus
 * goes back to the button). On a wide screen the chevron collapses the menu to a rail and the
 * page widens with it. Click an entry to make it the current one.
 */
export const Workspace: Story = {
  render: () => ({
    props: {
      labels: LABELS,
      main: MAIN,
      supporting: SUPPORTING,
      collapsed: false,
      open: false,
      current: 'descriptions',
      menuIcon: ICON.menu,
      titles: Object.fromEntries([...MAIN, ...SUPPORTING].map((entry) => [entry.id, entry.label])),
    },
    moduleMetadata: { imports: [...IMPORTS, Button] },
    template: `
      <div style="display: flex; min-height: 100vh">
        ${menu()}
        <div style="flex: 1; min-width: 0">
          <header style="display: flex; align-items: center; gap: 0.5rem; padding: 0.5rem 1rem;
                         border-bottom: 1px solid var(--color-border)">
            <button uiButton variant="outline" [uiSideNavToggle]="nav" aria-label="Open menu">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"
                   stroke-linecap="round" aria-hidden="true" focusable="false">
                <path [attr.d]="menuIcon" />
              </svg>
            </button>
            <strong>Workspace</strong>
          </header>
          <main style="padding: 1rem">
            <h1 style="margin-top: 0">{{ titles[current] }}</h1>
            <p>Heart failure cohort 2019-2024, Rare disease registry (ERN), COVID-19 ICU admissions.</p>
          </main>
        </div>
      </div>
    `,
  }),
};
