import { signal } from '@angular/core';
import type { Meta, StoryObj } from '@storybook/angular';
import { Button } from '../button/button';
import { Toast, type ToastLabels, type ToastLevel, type ToastMessage } from './toast';

const LEVELS: ToastLevel[] = ['success', 'error', 'info'];

const LABELS: ToastLabels = {
  region: 'Notifications',
  dismiss: 'Dismiss',
  level: { success: 'Success', error: 'Error', info: 'Information' },
};

/** Long enough to look at: the stories that are not about timing keep their messages. */
const AN_HOUR_MS = 60 * 60 * 1000;

const TEXT = {
  success: 'Dataset "Heart failure cohort 2019-2024" saved',
  error: 'Could not delete the distribution: it is still referenced by 2 datasets',
  info: 'A newer version of the Health-RI core schema (2.1.0) is available',
} as const satisfies Record<ToastLevel, string>;

interface ToastStoryArgs {
  level: ToastLevel;
  text: string;
}

const meta: Meta<ToastStoryArgs> = {
  title: 'Toast',
  parameters: { layout: 'fullscreen' },
  argTypes: {
    level: { control: 'inline-radio', options: LEVELS },
  },
  args: { level: 'success', text: TEXT.success },
  render: (args) => ({
    props: {
      labels: LABELS,
      toasts: [{ id: 'playground', level: args.level, text: args.text, duration: AN_HOUR_MS }],
    },
    moduleMetadata: { imports: [Toast] },
    template: `<ui-toast [toasts]="toasts" [labels]="labels" />`,
  }),
};
export default meta;

type Story = StoryObj<ToastStoryArgs>;

export const Playground: Story = {};

/**
 * Every level, a long message that wraps, and a short one, stacked as the app would show them.
 * They stay for an hour here; narrow the window to see the stack take its width.
 */
export const AllStates: Story = {
  render: () => ({
    props: {
      labels: LABELS,
      toasts: [
        { id: 'success', level: 'success', text: TEXT.success, duration: AN_HOUR_MS },
        { id: 'error', level: 'error', text: TEXT.error, duration: AN_HOUR_MS },
        { id: 'info', level: 'info', text: TEXT.info, duration: AN_HOUR_MS },
        { id: 'short', level: 'success', text: 'Saved', duration: AN_HOUR_MS },
        {
          id: 'long',
          level: 'error',
          text:
            'Not published: the dataset has no licence, no contact point and no EU data theme ' +
            '(HEAL, SOCI), and the temporal coverage P1Y2M ends before it starts',
          duration: AN_HOUR_MS,
        },
      ] satisfies ToastMessage[],
    },
    moduleMetadata: { imports: [Toast] },
    template: `<ui-toast [toasts]="toasts" [labels]="labels" />`,
  }),
};

/**
 * Messages as an app sends them: each leaves by itself after five seconds, and its time stops
 * while the pointer is over it or focus is in it. The stack only asks for a message to go
 * (`dismiss`); this story removes it from the list.
 */
export const Dismissing: Story = {
  render: () => {
    const toasts = signal<readonly ToastMessage[]>([]);
    let count = 0;
    return {
      props: {
        labels: LABELS,
        toasts,
        text: TEXT,
        add: (level: ToastLevel, text: string) => {
          count += 1;
          toasts.update((list) => [...list, { id: `toast-${count}`, level, text }]);
        },
        remove: (id: string) => toasts.update((list) => list.filter((toast) => toast.id !== id)),
      },
      moduleMetadata: { imports: [Toast, Button] },
      template: `
        <div style="display: flex; flex-wrap: wrap; gap: 0.5rem; padding: 1rem">
          <button uiButton type="button" (click)="add('success', text.success)">Save a dataset</button>
          <button uiButton variant="outline" type="button" (click)="add('error', text.error)">Fail a delete</button>
          <button uiButton variant="outline" type="button" (click)="add('info', text.info)">Announce a schema</button>
        </div>
        <ui-toast [toasts]="toasts()" [labels]="labels" (dismiss)="remove($event)" />
      `,
    };
  },
};
