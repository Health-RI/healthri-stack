/**
 * How the option picker presents a vocabulary, ported from fairdata-form's
 * `uxmapper/options/presentation_mode.py`:
 *
 * - `list`: a handful of options, all visible as radios or checkboxes.
 * - `dropdown`: a combobox that lists every option and filters while the user types.
 * - `search`: a combobox the consumer fills with matches as the user types (type first).
 * - `browse`: search, plus an expandable tree for a real hierarchy.
 */
export type PresentationMode = 'list' | 'dropdown' | 'search' | 'browse';

/** At most this many options are shown as a `list`. */
export const LIST_MAX = 6;
/** At most this many options are a `dropdown`; more are a `search`. */
export const DROPDOWN_MAX = 300;
/** A tree needs more than this many options to be browsed... */
export const BROWSE_MIN = 30;
/** ...more than this many levels... */
export const BROWSE_MIN_DEPTH = 2;
/** ...and at least this share of its options under a broader concept. */
export const BROWSE_MIN_SHARE = 0.5;

/**
 * What `presentationMode` decides from. An object, not positional numbers: three adjacent numbers
 * (`count`, `depth`, `hierarchyShare`) are too easy to pass in the wrong order.
 */
export interface VocabularyShape {
  /** How many options the vocabulary has. */
  readonly count: number;
  /** How many levels deep its hierarchy goes (1 for a flat list). */
  readonly depth: number;
  /** The share (0 to 1) of its options that sit under a broader concept. */
  readonly hierarchyShare: number;
  /** Whether the field also takes a typed IRI. */
  readonly freeIri?: boolean;
}

/**
 * The presentation for a vocabulary of the given shape.
 *
 * `browse` is for a real tree: deeper than two levels, more than `BROWSE_MIN` options, and most of
 * them under a parent. The EU country table has a few territories under their state (depth 3) but
 * is a flat list; DPV purposes and the high-value dataset categories are trees.
 *
 * A field that takes a typed IRI (`freeIri`) is never a `list`: radios and checkboxes have no
 * input to type in, so it is a `dropdown` instead.
 *
 * This is a rule for the consumer to apply (an author may also override it per field); the picker
 * itself takes the mode as an input and never computes it.
 */
export function presentationMode({
  count,
  depth,
  hierarchyShare,
  freeIri = false,
}: VocabularyShape): PresentationMode {
  if (count > BROWSE_MIN && depth > BROWSE_MIN_DEPTH && hierarchyShare >= BROWSE_MIN_SHARE) {
    return 'browse';
  }
  if (count <= LIST_MAX && !freeIri) {
    return 'list';
  }
  if (count <= DROPDOWN_MAX) {
    return 'dropdown';
  }
  return 'search';
}
