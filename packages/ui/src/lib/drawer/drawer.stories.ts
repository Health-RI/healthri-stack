import type { Meta, StoryObj } from '@storybook/angular';
import { Button } from '../button/button';
import { FormField } from '../form-field/form-field';
import { FormFieldControl } from '../form-field/form-field-control';
import { TextField } from '../text-field/text-field';
import { Drawer, type DrawerLabels, type DrawerSize } from './drawer';

const SIZES: DrawerSize[] = ['default', 'wide'];

const LABELS: DrawerLabels = { close: 'Close', loading: 'Loading…' };

const IMPORTS = [Drawer, Button, FormField, FormFieldControl, TextField];

/** The fields of a publisher, the record a dataset's "Publisher" field links to. */
const PUBLISHER_FIELDS = `
  <div class="form-stack">
    <ui-form-field label="Name" [required]="true">
      <input uiTextField uiFormFieldControl type="text" value="Radboud university medical center" />
    </ui-form-field>
    <ui-form-field label="Identifier" hint="A ROR or other persistent identifier.">
      <input uiTextField uiFormFieldControl type="url" value="https://ror.org/05wg1m734" />
    </ui-form-field>
    <ui-form-field label="Home page">
      <input uiTextField uiFormFieldControl type="url" value="https://www.radboudumc.nl" />
    </ui-form-field>
  </div>
`;

interface DrawerStoryArgs {
  heading: string;
  size: DrawerSize;
  loading: boolean;
  closeOnDismiss: boolean;
}

const meta: Meta<DrawerStoryArgs> = {
  title: 'Drawer',
  argTypes: {
    size: { control: 'inline-radio', options: SIZES },
  },
  args: { heading: 'Edit publisher', size: 'default', loading: false, closeOnDismiss: true },
  render: (args) => ({
    props: { ...args, labels: LABELS, open: false, reasons: [] as string[] },
    moduleMetadata: { imports: IMPORTS },
    template: `
      <button uiButton type="button" (click)="open = true">Open drawer</button>
      <p>Dismissed by: {{ reasons.length ? reasons.join(', ') : 'nothing yet' }}</p>
      <ui-drawer
        [heading]="heading"
        [labels]="labels"
        [size]="size"
        [loading]="loading"
        [closeOnDismiss]="closeOnDismiss"
        [(open)]="open"
        (dismiss)="reasons = reasons.concat($event)"
      >
        ${PUBLISHER_FIELDS}
        <button uiDrawerFooter uiButton variant="outline" type="button" (click)="open = false">Cancel</button>
        <button uiDrawerFooter uiButton type="button" (click)="open = false">Save</button>
      </ui-drawer>
    `,
  }),
};
export default meta;

type Story = StoryObj<DrawerStoryArgs>;

/** Open it, then close it with its button, Escape or a click beside it. */
export const Playground: Story = {};

/**
 * Three drawers open at once, as a stack: a wide one with long content and actions at the bottom,
 * a record loading over it, and on top one without actions. Each nested level is inset, and only
 * the top one dims the page. Narrow the window to see them take the whole width less their inset.
 */
export const AllStates: Story = {
  render: () => ({
    props: {
      labels: LABELS,
      first: true,
      second: true,
      third: true,
      sections: [
        'General',
        'Coverage',
        'Access and use',
        'Distributions',
        'Provenance',
        'Quality and conformance',
      ],
    },
    moduleMetadata: { imports: IMPORTS },
    template: `
      <button uiButton type="button" (click)="first = true; second = true; third = true">Open the stack again</button>
      <ui-drawer heading="New dataset series" size="wide" [labels]="labels" [(open)]="first">
        @for (section of sections; track section) {
          <h3>{{ section }}</h3>
          <ui-form-field [label]="section + ' notes'">
            <textarea uiTextField uiFormFieldControl rows="4"></textarea>
          </ui-form-field>
        }
        <button uiDrawerFooter uiButton variant="outline" type="button" (click)="first = false">Cancel</button>
        <button uiDrawerFooter uiButton type="button" (click)="first = false">Save</button>
      </ui-drawer>
      <ui-drawer heading="Publisher" [depth]="1" [loading]="true" [labels]="labels" [(open)]="second" />
      <ui-drawer heading="Contact point" [depth]="2" [labels]="labels" [(open)]="third">
        <p>Data access desk, Radboudumc. Reachable on working days.</p>
      </ui-drawer>
    `,
  }),
};

/**
 * Drawers stack: the dataset's publisher opens in a drawer, and the publisher's contact point in a
 * second one over it. Closing the top one returns focus to the button that opened it.
 */
export const Stacking: Story = {
  render: () => ({
    props: { labels: LABELS, publisher: false, contact: false },
    moduleMetadata: { imports: IMPORTS },
    template: `
      <p>Dataset: Heart failure cohort (2015–2023)</p>
      <button uiButton type="button" (click)="publisher = true">Edit publisher</button>
      <ui-drawer heading="Edit publisher" [labels]="labels" [(open)]="publisher">
        ${PUBLISHER_FIELDS}
        <p>
          <button uiButton variant="outline" type="button" (click)="contact = true">Edit contact point</button>
        </p>
        <ui-drawer heading="Edit contact point" [labels]="labels" [(open)]="contact">
          <div class="form-stack">
            <ui-form-field label="Name">
              <input uiTextField uiFormFieldControl type="text" value="Data access desk" />
            </ui-form-field>
            <ui-form-field label="Email">
              <input uiTextField uiFormFieldControl type="email" value="dataaccess@example.org" />
            </ui-form-field>
          </div>
          <button uiDrawerFooter uiButton type="button" (click)="contact = false">Done</button>
        </ui-drawer>
        <button uiDrawerFooter uiButton variant="outline" type="button" (click)="publisher = false">Cancel</button>
        <button uiDrawerFooter uiButton type="button" (click)="publisher = false">Save</button>
      </ui-drawer>
    `,
  }),
};

/**
 * Without \`closeOnDismiss\` the consumer decides: a draft with something typed in it asks before
 * it is thrown away, an empty one closes at once. The question is part of the page, never a
 * native confirm.
 */
export const UnsavedDraft: Story = {
  render: () => ({
    props: { labels: LABELS, open: false, typed: '', asking: false },
    moduleMetadata: { imports: IMPORTS },
    template: `
      <button uiButton type="button" (click)="open = true; typed = ''; asking = false">New distribution</button>
      <ui-drawer
        heading="New distribution"
        [labels]="labels"
        [closeOnDismiss]="false"
        [(open)]="open"
        (dismiss)="typed ? (asking = true) : (open = false)"
      >
        <ui-form-field label="Access URL" hint="Type something, then try to close the drawer.">
          <input uiTextField uiFormFieldControl type="url" [value]="typed" (input)="typed = $any($event.target).value" />
        </ui-form-field>
        <ng-container ngProjectAs="[uiDrawerFooter]">
        @if (asking) {
          <p uiDrawerFooter role="alert" style="margin: 0; margin-inline-end: auto">Discard this draft?</p>
          <button uiDrawerFooter uiButton variant="outline" type="button" (click)="asking = false">Keep editing</button>
          <button uiDrawerFooter uiButton type="button" (click)="asking = false; open = false">Discard</button>
        } @else {
          <button uiDrawerFooter uiButton variant="outline" type="button" (click)="typed ? (asking = true) : (open = false)">Cancel</button>
          <button uiDrawerFooter uiButton type="button" (click)="open = false">Save</button>
        }
        </ng-container>
      </ui-drawer>
    `,
  }),
};
