/**
 * One choice the option picker offers, shows as a chip or lists in its tree. The picker knows
 * options, not vocabularies: whatever the source (an EU authority table, DPV, a live registry), the
 * consumer maps its concepts to this shape. Ported from fairdata-form's `Option`.
 */
export interface PickerOption {
  /** What an answer stores: the concept IRI. */
  readonly key: string;
  /** The label in the user's language, e.g. "Netherlands". */
  readonly label: string;
  /**
   * The secondary line under the label: a notation (`NLD`), a short definition, or the path in a
   * hierarchy. Clamped to two lines in the listbox.
   */
  readonly description?: string;
  /**
   * The vocabulary the option comes from, e.g. "Countries". Consecutive options with the same
   * group are listed under one group heading, and a chip shows it as its source tag. Leave it unset
   * when the field has a single vocabulary: then no heading or tag is shown, as in the original.
   */
  readonly group?: string;
  /**
   * Every label, alternative label and the notation, for the dropdown's in-browser filter; the
   * label (and the description) when unset.
   */
  readonly searchText?: string;
  /** Withdrawn by its source: still a valid stored answer (shown struck through), never offered. */
  readonly deprecated?: boolean;
  /** A typed IRI that no vocabulary holds: its chip says "IRI" and can be edited again. */
  readonly free?: boolean;
}
