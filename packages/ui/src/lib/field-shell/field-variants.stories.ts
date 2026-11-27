import type { Meta, StoryObj } from '@storybook/angular';
import { ControlState } from '../control-state/control-state';
import { DateTimeInput, type DateTimeInputLabels } from '../date-time-input/date-time-input';
import { DurationInput, type DurationInputLabels } from '../duration-input/duration-input';
import {
  FieldSaveStatus,
  type FieldSaveStatusLabels,
} from '../field-save-status/field-save-status';
import { FormFieldControl } from '../form-field/form-field-control';
import { TextField } from '../text-field/text-field';
import { FieldShell, type FieldShellLabels } from './field-shell';

/**
 * fairdata-form's single-value widgets (`text.html`, `email.html`, `uri.html`, `textarea.html`,
 * `duration.html`, `datetime.html`) composed from `@health-ri/ui` primitives. The text-like ones add
 * nothing of their own to a native control, so they are no component here: each is a native input
 * of the right type with `uiTextField`, inside a `FieldShell` and a `ControlState`, exactly as the
 * original is a `.form-control` inside its field. Only the duration and the date-time have a
 * component (`DurationInput`, `DateTimeInput`), because only they add behaviour.
 *
 * - Text: `type="text"`, or `type="number"` for a numeric datatype (a spinner, a numeric keyboard).
 * - Email: `type="email"` with the placeholder `name@example.org`; the `mailto:` the store adds is
 *   the consumer's to add and strip, so the person only ever sees the address.
 * - URL: `type="url"` with the placeholder `https://`.
 * - Textarea: four rows.
 */
const LABELS: FieldShellLabels = { required: 'Required', recommended: 'Recommended' };
const SAVE_LABELS: FieldSaveStatusLabels = {
  saved: 'Saved',
  notSaved: 'Not saved',
  retry: 'Retry',
  save: 'Save',
};
const DURATION_LABELS: DurationInputLabels = {
  number: 'Number',
  period: 'Period',
  choosePeriod: 'Choose a period',
  units: {
    minutes: 'minutes',
    hours: 'hours',
    days: 'days',
    weeks: 'weeks',
    months: 'months',
    years: 'years',
  },
  storedAs: 'Stored as',
  notADuration: 'This is not a valid duration. Enter a number and a period to replace it.',
};
const DATE_LABELS: DateTimeInputLabels = {
  date: 'Date',
  time: 'Time (optional)',
  notADate: 'This is not a valid date. Pick one to replace it:',
};

const IMPORTS = [
  FieldShell,
  FieldSaveStatus,
  ControlState,
  FormFieldControl,
  TextField,
  DurationInput,
  DateTimeInput,
];

interface Variant {
  readonly validity: 'valid' | 'invalid' | null;
  readonly error: string | null;
  readonly disabled: boolean;
}

/** One field of each kind, all in one state, for one story. */
function renderVariants(variant: Variant, values: Record<string, string>) {
  return {
    props: {
      ...variant,
      values,
      labels: LABELS,
      saveLabels: SAVE_LABELS,
      durationLabels: DURATION_LABELS,
      dateLabels: DATE_LABELS,
    },
    moduleMetadata: { imports: IMPORTS },
    template: `
      <div class="form-stack" style="max-width: 36rem">
        <ui-field-shell label="Title" [required]="true" [labels]="labels" [error]="error"
          hint="The name of the dataset, as people would search for it.">
          <ui-field-save-status uiFieldShellAside state="saved" [labels]="saveLabels" />
          <ui-control-state [validity]="validity" [block]="true">
            <input uiTextField uiFormFieldControl type="text" [value]="values['title']" [disabled]="disabled" />
          </ui-control-state>
        </ui-field-shell>

        <ui-field-shell label="Number of records" [labels]="labels" [error]="error"
          help="A numeric datatype (xsd:integer) gets a number input.">
          <ui-control-state [validity]="validity">
            <input uiTextField uiFormFieldControl type="number" style="inline-size: 11rem"
              [value]="values['records']" [disabled]="disabled" />
          </ui-control-state>
        </ui-field-shell>

        <ui-field-shell label="Contact email" [recommended]="true" [labels]="labels" [error]="error">
          <ui-control-state [validity]="validity" [block]="true">
            <input uiTextField uiFormFieldControl type="email" placeholder="name@example.org"
              [value]="values['email']" [disabled]="disabled" />
          </ui-control-state>
        </ui-field-shell>

        <ui-field-shell label="Landing page" [recommended]="true" [labels]="labels" [error]="error"
          hint="The web page about this dataset.">
          <ui-control-state [validity]="validity" [block]="true">
            <input uiTextField uiFormFieldControl type="url" placeholder="https://"
              [value]="values['url']" [disabled]="disabled" />
          </ui-control-state>
        </ui-field-shell>

        <ui-field-shell label="Description" [required]="true" [labels]="labels" [error]="error"
          help="Who and what the data is about, and how it was collected.">
          <ui-control-state [validity]="validity" [block]="true">
            <textarea uiTextField uiFormFieldControl rows="4" [value]="values['description']" [disabled]="disabled"></textarea>
          </ui-control-state>
        </ui-field-shell>

        <ui-field-shell label="Temporal resolution" [labels]="labels" [error]="error"
          hint="How often the data was collected.">
          <ui-duration-input [value]="values['duration']" [labels]="durationLabels"
            [validity]="validity" [disabled]="disabled" />
        </ui-field-shell>

        <ui-field-shell label="Issued" [labels]="labels" [error]="error" help="An xsd:date: a date only.">
          <ui-date-time-input kind="date" [value]="values['date']" [labels]="dateLabels"
            [validity]="validity" [disabled]="disabled" />
        </ui-field-shell>

        <ui-field-shell label="Modified" [labels]="labels" [error]="error"
          help="An xsd:dateTime: a date and an optional time, in your own time zone.">
          <ui-date-time-input kind="dateTime" [value]="values['dateTime']" [labels]="dateLabels"
            [validity]="validity" [disabled]="disabled" />
        </ui-field-shell>
      </div>
    `,
  };
}

const FILLED: Record<string, string> = {
  title: 'Heart failure cohort 2019-2024',
  records: '12480',
  email: 'datadesk@example.org',
  url: 'https://example.org/datasets/heart-failure',
  description:
    'Adults with chronic heart failure followed for five years after diagnosis in three Dutch academic hospitals.',
  duration: 'P3M',
  date: '2024-03-01',
  dateTime: '2024-11-05T08:30:00.000Z',
};

const EMPTY: Record<string, string> = Object.fromEntries(
  Object.keys(FILLED).map((key) => [key, '']),
);

const INVALID: Record<string, string> = {
  title: 'x',
  records: '-3',
  email: 'datadesk at example',
  url: 'example.org/heart',
  description: '',
  duration: 'about three months',
  date: 'March 2024',
  dateTime: 'last autumn',
};

const meta: Meta = {
  title: 'FieldVariants',
};
export default meta;

type Story = StoryObj;

/** Every single-value widget, filled and valid. */
export const AllVariants: Story = {
  render: () => renderVariants({ validity: 'valid', error: null, disabled: false }, FILLED),
};

/** Nothing entered yet: the placeholders, no icons. */
export const Empty: Story = {
  render: () => renderVariants({ validity: null, error: null, disabled: false }, EMPTY),
};

/**
 * Stored values the validator flagged (store-then-flag: kept, never thrown away). The duration and
 * the dates show stored text they can't read as it is, with a message, instead of an empty control.
 */
export const Invalid: Story = {
  render: () =>
    renderVariants(
      { validity: 'invalid', error: 'This value does not match the schema.', disabled: false },
      INVALID,
    ),
};

/** The read-only modelling preview: every control disabled. */
export const Disabled: Story = {
  render: () => renderVariants({ validity: null, error: null, disabled: true }, FILLED),
};
