import { Component, computed, input, output } from '@angular/core';
import { Banner, Button } from '@health-ri/ui';
import type { CreatedTicket, Draft, FieldSpec, Template } from '../../core/chat.model';
import type { Product } from '../../core/product.model';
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
  imports: [Banner, Button, TicketCreation],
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
