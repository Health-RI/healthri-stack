import { Service } from '@angular/core';
import type { CreatedTicket, Draft, DraftReadiness, Template } from './chat.model';

/** Where a draft stands, as the overview and its card say it. */
export type DraftStatus = 'in-jira' | 'ready' | 'not-ready' | 'checking';

export interface OverviewRow {
  id: string;
  title: string;
  /** The ticket type as the person reads it ("Bug", "User story"). */
  typeLabel: string;
  status: DraftStatus;
  /** What still stands in the way, when not ready. */
  problems: readonly string[];
  /** The Jira ticket, when the draft already became one. */
  ticket?: CreatedTicket;
}

export interface Overview {
  /** Drafts still to create, in conversation order. */
  open: OverviewRow[];
  /** Drafts already created in Jira, in conversation order. */
  inJira: OverviewRow[];
  readyCount: number;
  notReadyCount: number;
}

/**
 * Puts the drafts, what became of them in Jira and the server's readiness answer together into
 * one overview: which drafts are ready, which are not and why, and which are already in Jira.
 * Readiness comes from the server (`DraftReadinessService`); a draft it has not answered for yet
 * (just drafted or edited) is "checking", never guessed.
 */
@Service()
export class DraftsOverviewService {
  build(
    drafts: readonly Draft[],
    created: Readonly<Record<string, CreatedTicket>>,
    readiness: readonly DraftReadiness[],
    templates: readonly Template[],
  ): Overview {
    const rows = drafts.map((draft): OverviewRow => {
      const ticket = Object.entries(created).find(([id]) => id === draft.id)?.[1];
      const check = readiness.find((candidate) => candidate.id === draft.id);
      const typeLabel =
        templates.find((template) => template.ticket_type === draft.ticket_type)?.label ??
        draft.ticket_type;
      const base = { id: draft.id, title: draft.title, typeLabel };
      if (ticket !== undefined) {
        return { ...base, status: 'in-jira', problems: [], ticket };
      }
      if (check === undefined) {
        return { ...base, status: 'checking', problems: [] };
      }
      return { ...base, status: check.ready ? 'ready' : 'not-ready', problems: check.problems };
    });
    const open = rows.filter((row) => row.status !== 'in-jira');
    return {
      open,
      inJira: rows.filter((row) => row.status === 'in-jira'),
      readyCount: open.filter((row) => row.status === 'ready').length,
      notReadyCount: open.filter((row) => row.status === 'not-ready').length,
    };
  }
}
