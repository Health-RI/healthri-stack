import { Component, computed, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Banner, Button } from '@health-ri/ui';
import type { CreatedTicket, Draft, Template } from '../../core/chat.model';
import { ConversationService } from '../../core/conversation.service';
import type { Product } from '../../core/product.model';
import { TemplateService } from '../../core/template.service';
import { DraftCard } from '../draft-card/draft-card';
import { TemplatePreview } from '../template-preview/template-preview';

/** The right-hand side: the empty templates until there are drafts, then the drafts. */
@Component({
  selector: 'pob-drafts-panel',
  imports: [Banner, Button, DraftCard, TemplatePreview],
  templateUrl: './drafts-panel.html',
  styleUrl: './drafts-panel.scss',
})
export class DraftsPanel {
  private readonly templateService = inject(TemplateService);
  protected readonly conversation = inject(ConversationService);

  readonly product = input.required<Product>();

  protected readonly templates = rxResource({ stream: () => this.templateService.list() });

  /** The templates this product's Jira project can take. */
  protected readonly available = computed<Template[]>(() =>
    (this.templates.hasValue() ? this.templates.value() : []).filter((template) =>
      this.product().ticket_types.includes(template.ticket_type),
    ),
  );

  protected templateOf(draft: Draft): Template | undefined {
    return this.available().find((template) => template.ticket_type === draft.ticket_type);
  }

  protected onCreated(draft: Draft, ticket: CreatedTicket): void {
    this.conversation.markCreated(draft.id, ticket);
  }
}
