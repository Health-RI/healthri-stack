import { Component, computed, input, output } from '@angular/core';

/**
 * What the proposal shows, which the consumer decides from the field's stored value:
 *
 * - `propose`: the field is empty, so the default is shown as a value with a Confirm button.
 * - `reset`: the field holds something else, so a "Reset to default" button.
 * - `none`: the default is what's stored (or there is none), so nothing.
 */
export type DefaultProposalState = 'propose' | 'reset' | 'none';

/** The words of the proposal; the app's to word. */
export interface DefaultProposalLabels {
  /** The quiet tag before the value, e.g. "Default". */
  readonly tag: string;
  /** e.g. "Confirm" */
  readonly confirm: string;
  /** e.g. "Reset to default" */
  readonly reset: string;
  /** The accessible name of the button that sets the proposal aside, e.g. "Dismiss". */
  readonly dismiss: string;
}

/**
 * A field's suggested default value (SHACL's `sh:defaultValue`), below its control, ported from
 * fairdata-form's `_default_proposal.html`. Nothing is stored until the user accepts it: while the
 * field is empty the default shows as a value marked "Default", dashed as not yet stored, with a
 * Confirm button; once the field holds something else it shrinks to a "Reset to default" button.
 * Both emit `accept`, and the consumer stores the default exactly like a typed or picked value
 * (a reset replaces every stored value with it).
 *
 * Purely presentational: `state` says which of the two shows, `accept` and `dismiss` carry the
 * user's choice back.
 */
@Component({
  selector: 'ui-default-proposal',
  templateUrl: './default-proposal.html',
  styleUrl: './default-proposal.scss',
})
export class DefaultProposal {
  /** The default as it would be stored (an IRI, a literal); the tooltip of the shown value. */
  readonly value = input.required<string>();
  /** How the default reads (a vocabulary term's label); the value itself when absent. */
  readonly display = input<string | null>(null);
  readonly state = input.required<DefaultProposalState>();
  readonly labels = input.required<DefaultProposalLabels>();
  /**
   * Shows a button that sets the proposal aside (`dismiss`). fairdata-form has none: an empty
   * field keeps offering its default.
   */
  readonly dismissible = input(false);
  /** A read-only preview: the proposal shows, its buttons don't act. */
  readonly disabled = input(false);

  readonly accept = output();
  readonly dismiss = output();

  private readonly idPrefix = `ui-default-proposal-${crypto.randomUUID()}`;
  protected readonly tagId = `${this.idPrefix}-tag`;
  protected readonly valueId = `${this.idPrefix}-value`;

  protected readonly shown = computed(() => this.display() ?? this.value());
}
