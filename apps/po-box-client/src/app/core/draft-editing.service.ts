import { Service } from '@angular/core';
import type { Draft, DraftField, FieldSpec, Template } from './chat.model';

/** The longest title Jira takes (`MAX_TITLE_CHARS` in `po-box-server`'s `draft.rs`). */
export const MAX_TITLE_CHARS = 255;

/** What the edit form holds: the title and one string per template field, by field key. */
export interface DraftForm {
  title: string;
  /** A list or steps field holds one item per line; a text or line field holds its text. */
  values: ReadonlyMap<string, string>;
}

const LINE_BREAK = /\r?\n/;
const LINE_BREAK_RUN = /\s*\r?\n\s*/g;

/** Whether a field is a list of items (bullets or numbered steps) rather than text. */
function isList(spec: FieldSpec): boolean {
  return spec.kind === 'list' || spec.kind === 'steps';
}

/**
 * Turning a draft into something a person can edit, and back. The edit is plain text in, plain
 * text out: the same shapes the assistant writes, so the server (which re-checks a draft before
 * it goes to the assistant or to Jira) treats an edited draft exactly like one it was given.
 */
@Service()
export class DraftEditing {
  /** The form for `draft`, with one entry per field of `template`, in the template's order. */
  formOf(draft: Draft, template: Template): DraftForm {
    const values = new Map<string, string>();
    for (const spec of template.fields) {
      const field = draft.fields.find((candidate) => candidate.key === spec.key);
      values.set(spec.key, isList(spec) ? (field?.items ?? []).join('\n') : (field?.text ?? ''));
    }
    return { title: draft.title, values };
  }

  /**
   * The draft the form describes: `original`'s id and type, the form's title and the template's
   * fields. Text is trimmed; a list keeps its non-blank lines as items; a one-line field never
   * holds a line break.
   */
  draftFrom(original: Draft, template: Template, form: DraftForm): Draft {
    const fields: DraftField[] = template.fields.map((spec) => {
      const value = form.values.get(spec.key) ?? '';
      if (isList(spec)) {
        const items = value
          .split(LINE_BREAK)
          .map((line) => line.trim())
          .filter((line) => line !== '');
        return { key: spec.key, text: '', items };
      }
      const text = spec.kind === 'line' ? value.replace(LINE_BREAK_RUN, ' ') : value;
      return { key: spec.key, text: text.trim(), items: [] };
    });
    return { ...original, title: form.title.trim(), fields };
  }

  /** Why the title cannot be saved, or `null` when it can. */
  titleProblem(title: string): string | null {
    return title.trim() === '' ? 'The ticket needs a title' : null;
  }

  /** What to tell the person about a field: the template's hint, plus how a list is written. */
  hintOf(spec: FieldSpec): string {
    if (!isList(spec)) {
      return spec.hint;
    }
    // The templates' hints are phrases without a full stop of their own; without one, the two
    // would run together ("one per item One item per line.").
    const hint = spec.hint.trim();
    const sentence = hint === '' || /[.!?]$/.test(hint) ? hint : `${hint}.`;
    return `${sentence} One item per line.`.trim();
  }

  /** Whether a field is edited on one line rather than in a larger box. */
  isOneLine(spec: FieldSpec): boolean {
    return spec.kind === 'line';
  }
}
