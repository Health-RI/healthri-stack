import { signal } from '@angular/core';
import type { Meta, StoryObj } from '@storybook/angular';
import { FormField } from '../form-field/form-field';
import { FormFieldControl } from '../form-field/form-field-control';
import { TextField } from '../text-field/text-field';
import { DetailPanel, type DetailPanelLabels, type DetailPanelState } from './detail-panel';

const STATES: DetailPanelState[] = ['empty', 'loading', 'loaded'];

const LABELS: DetailPanelLabels = {
  close: 'Close',
  back: 'Back to the list',
  loading: 'Loading…',
};

interface Agent {
  readonly id: string;
  readonly name: string;
  readonly homepage: string;
}

/** Supporting records of the "Agent" type: publishers and creators of datasets. */
const AGENTS: Agent[] = [
  { id: 'lumc', name: 'Leiden University Medical Center', homepage: 'https://example.org/lumc' },
  { id: 'umcu', name: 'UMC Utrecht, Julius Center', homepage: 'https://example.org/julius' },
  { id: 'rivm', name: 'National Institute for Public Health', homepage: 'https://example.org/rivm' },
  { id: 'bbmri', name: 'BBMRI.nl biobank network', homepage: 'https://example.org/bbmri' },
];

/** What the panel shows while nothing is selected. */
const EMPTY = `
  <div uiDetailPanelEmpty>
    <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.5"
         stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
      <path d="M4 13h3l3 3h4l3-3h3M4 13v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5M4 13l2-8h12l2 8" />
    </svg>
    <p style="margin: 0">Nothing selected. Choose an agent from the list to edit it here.</p>
  </div>
`;

/** A loaded agent's form, for an `agent` in the template's scope. */
const FORM = `
  <ui-form-field label="Name" hint="The organisation's full name.">
    <input uiTextField uiFormFieldControl type="text" [value]="agent.name" />
  </ui-form-field>
  <ui-form-field label="Homepage">
    <input uiTextField uiFormFieldControl type="url" [value]="agent.homepage" />
  </ui-form-field>
`;

interface DetailPanelStoryArgs {
  open: boolean;
  state: DetailPanelState;
  heading: string;
}

const meta: Meta<DetailPanelStoryArgs> = {
  title: 'DetailPanel',
  parameters: { layout: 'fullscreen' },
  argTypes: {
    state: { control: 'inline-radio', options: STATES },
  },
  args: { open: true, state: 'loaded', heading: AGENTS[0].name },
  render: (args) => ({
    props: { ...args, labels: LABELS, agent: AGENTS[0] },
    moduleMetadata: { imports: [DetailPanel, FormField, FormFieldControl, TextField] },
    template: `
      <div style="display: flex; min-height: 100vh">
        <main style="flex: 1; min-width: 0; padding: 1rem">
          <p>The list goes here; the panel pushes it narrower on a wide screen.</p>
        </main>
        <ui-detail-panel
          ariaLabel="Selected agent"
          [labels]="labels"
          [open]="open"
          [state]="state"
          [heading]="state === 'empty' ? null : heading"
        >
          ${EMPTY}
          ${FORM}
        </ui-detail-panel>
      </div>
    `,
  }),
};
export default meta;

type Story = StoryObj<DetailPanelStoryArgs>;

export const Playground: Story = {};

/**
 * Empty, loading and loaded side by side at a fixed height, and a long heading. Below the
 * breakpoint each one would take the whole screen, so they cover each other: see `SplitView`.
 */
export const AllStates: Story = {
  render: () => ({
    props: {
      labels: LABELS,
      agent: AGENTS[0],
      panels: [
        { state: 'empty', heading: null },
        { state: 'loading', heading: AGENTS[1].name },
        { state: 'loaded', heading: AGENTS[0].name },
        {
          state: 'loaded',
          heading: 'Dutch Cardiovascular Alliance, Heart failure cohort 2019-2024 working group',
        },
      ],
    },
    moduleMetadata: { imports: [DetailPanel, FormField, FormFieldControl, TextField] },
    template: `
      <div style="display: flex; flex-wrap: wrap; gap: 1rem; padding: 1rem;
                  --ui-detail-panel-height: 24rem; --ui-detail-panel-width: 22rem">
        @for (panel of panels; track $index) {
          <div style="display: flex; border: 1px solid var(--color-border)">
            <ui-detail-panel
              ariaLabel="Selected agent"
              [labels]="labels"
              [open]="true"
              [state]="panel.state"
              [heading]="panel.heading"
            >
              ${EMPTY}
          ${FORM}
            </ui-detail-panel>
          </div>
        }
      </div>
    `,
  }),
};

/**
 * A list with the panel beside it. A row opens the panel, which loads for a moment and then shows
 * the agent's form; close it with its button or Escape, and focus goes back to the row. Narrow
 * the window below the breakpoint to see it take the whole screen with a Back button.
 */
export const SplitView: Story = {
  render: () => {
    const open = signal(false);
    const state = signal<DetailPanelState>('empty');
    const selected = signal<Agent | null>(null);
    let pending: ReturnType<typeof setTimeout> | undefined;
    return {
      props: {
        labels: LABELS,
        agents: AGENTS,
        open,
        state,
        selected,
        select: (agent: Agent) => {
          clearTimeout(pending);
          selected.set(agent);
          open.set(true);
          state.set('loading');
          pending = setTimeout(() => state.set('loaded'), 700);
        },
        close: () => {
          clearTimeout(pending);
          selected.set(null);
          open.set(false);
          state.set('empty');
        },
      },
      moduleMetadata: { imports: [DetailPanel, FormField, FormFieldControl, TextField] },
      template: `
        <div style="display: flex; min-height: 100vh">
          <main style="flex: 1; min-width: 0; padding: 1rem">
            <h1 style="margin-top: 0">Agents</h1>
            <ul style="display: grid; gap: 0.25rem; margin: 0; padding: 0; list-style: none">
              @for (agent of agents; track agent.id) {
                <li>
                  <button
                    type="button"
                    style="width: 100%; padding: 0.75rem; font: inherit; text-align: start; cursor: pointer;
                           color: var(--color-text); background: var(--color-surface);
                           border: 1px solid var(--color-border-control); border-radius: var(--radius-md)"
                    [attr.aria-pressed]="selected()?.id === agent.id"
                    (click)="select(agent)"
                  >
                    {{ agent.name }}
                  </button>
                </li>
              }
            </ul>
          </main>
          <ui-detail-panel
            ariaLabel="Selected agent"
            [labels]="labels"
            [open]="open()"
            [state]="state()"
            [heading]="selected()?.name ?? null"
            (dismiss)="close()"
          >
            ${EMPTY}
            @if (selected(); as agent) {
              ${FORM}
            }
          </ui-detail-panel>
        </div>
      `,
    };
  },
};
