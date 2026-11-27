import { Component, computed, input, output, signal } from '@angular/core';
import { Banner, Button } from '@health-ri/ui';
import type { CreatedTicket, Draft, FieldSpec, Template } from '../../core/chat.model';
import type { Product } from '../../core/product.model';
import { DraftEditor } from '../draft-editor/draft-editor';
import { TicketCreation } from '../ticket-creation/ticket-creation';

/**
 * The marker the assistant writes where it does not know something (`UNKNOWN_MARKER` in
 * `po-box-server`'s `draft.rs`). The server refuses to create a ticket that still has one;
 * here it is only highlighted so the person sees what to answer.
 */
const UNKNOWN_MARKER = 'TBC';

interface Row {
  spec: FieldSpec;
  text: string;
  items: readonly string[];
  empty: boolean;
  unknown: boolean;
}

/** One draft, laid out by its template, with what it takes to make it a Jira ticket. */
@Component({
  selector: 'pob-draft-card',
  imports: [Banner, Button, DraftEditor, TicketCreation],
  templateUrl: './draft-card.html',
  styleUrl: './draft-card.scss',
})
export class DraftCard {
  readonly product = input.required<Product>();
  readonly draft = input.required<Draft>();
  readonly template = input.required<Template>();
  /** The Jira ticket this draft already became, if it did. */
  readonly created = input<CreatedTicket>();

  readonly ticketCreated = output<CreatedTicket>();
  readonly removed = output();
  /** The person saved their own version of the draft. */
  readonly edited = output<Draft>();
  /** The editor was opened (`true`) or closed, by saving or cancelling (`false`). */
  readonly editingChanged = output<boolean>();

  /** Whether the editor is open in place of the read-only view. */
  protected readonly editing = signal(false);

  protected startEditing(): void {
    this.editing.set(true);
    this.editingChanged.emit(true);
  }

  protected stopEditing(): void {
    this.editing.set(false);
    this.editingChanged.emit(false);
  }

  protected save(draft: Draft): void {
    this.edited.emit(draft);
    this.stopEditing();
  }

  protected readonly rows = computed<Row[]>(() =>
    this.template().fields.map((spec) => {
      const field = this.draft().fields.find((candidate) => candidate.key === spec.key);
      const text = field?.text ?? '';
      const items = field?.items ?? [];
      return {
        spec,
        text,
        items,
        empty: text.trim() === '' && items.length === 0,
        unknown: text.includes(UNKNOWN_MARKER) || items.some((i) => i.includes(UNKNOWN_MARKER)),
      };
    }),
  );
}
