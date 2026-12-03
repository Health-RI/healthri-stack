import { Component, computed, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Banner, Button } from '@health-ri/ui';
import type { CreatedTicket, Draft, DraftReadiness, Template } from '../../core/chat.model';
import { ConversationService } from '../../core/conversation.service';
import { DraftReadinessService } from '../../core/draft-readiness.service';
import { DraftsOverviewService } from '../../core/drafts-overview.service';
import type { Product } from '../../core/product.model';
import { TemplateService } from '../../core/template.service';
import { DraftCard } from '../draft-card/draft-card';
import { DraftsOverview } from '../drafts-overview/drafts-overview';
import { TemplatePreview } from '../template-preview/template-preview';

/**
 * The right-hand side: the empty templates until there are drafts, then an overview of where each
 * draft stands and the drafts themselves.
 */
@Component({
  selector: 'pob-drafts-panel',
  imports: [Banner, Button, DraftCard, DraftsOverview, TemplatePreview],
  templateUrl: './drafts-panel.html',
  styleUrl: './drafts-panel.scss',
})
export class DraftsPanel {
  private readonly templateService = inject(TemplateService);
  private readonly readinessService = inject(DraftReadinessService);
  private readonly overviewService = inject(DraftsOverviewService);
  protected readonly conversation = inject(ConversationService);

  readonly product = input.required<Product>();

  protected readonly templates = rxResource({ stream: () => this.templateService.list() });

  /** The templates this product's Jira project can take. */
  protected readonly available = computed<Template[]>(() =>
    (this.templates.hasValue() ? this.templates.value() : []).filter((template) =>
      this.product().ticket_types.includes(template.ticket_type),
    ),
  );

  /** Asked again whenever a draft changes: by the assistant, by hand, or by being discarded. */
  protected readonly readiness = rxResource({
    params: () => ({ productId: this.product().id, drafts: this.conversation.drafts() }),
    stream: ({ params }) => this.readinessService.check(params.productId, params.drafts),
  });

  /**
   * Where each draft stands. While the server is still answering for the current drafts, the
   * previous answer may be about text that has since changed, so nothing is claimed until then.
   */
  private readonly currentReadiness = computed<readonly DraftReadiness[]>(() =>
    this.readiness.hasValue() && !this.readiness.isLoading() ? this.readiness.value() : [],
  );

  protected readonly overview = computed(() =>
    this.overviewService.build(
      this.conversation.drafts(),
      this.conversation.created(),
      this.currentReadiness(),
      this.available(),
    ),
  );

  /** The server's readiness for one draft, once it has answered for the drafts as they are. */
  protected readinessOf(draft: Draft): DraftReadiness | undefined {
    return this.currentReadiness().find((check) => check.id === draft.id);
  }

  /** The element id of a draft's card, which the overview jumps to. */
  protected cardId(draft: Pick<Draft, 'id'>): string {
    return `pob-draft-${draft.id}`;
  }

  /** Brings a draft's card into view and moves focus to it, so the keyboard lands there too. */
  protected jumpTo(draftId: string): void {
    const card = document.getElementById(this.cardId({ id: draftId }));
    if (card === null) {
      return;
    }
    card.scrollIntoView({ block: 'start', behavior: 'smooth' });
    card.focus({ preventScroll: true });
  }

  protected templateOf(draft: Draft): Template | undefined {
    return this.available().find((template) => template.ticket_type === draft.ticket_type);
  }

  protected onCreated(draft: Draft, ticket: CreatedTicket): void {
    this.conversation.markCreated(draft.id, ticket);
  }
}
