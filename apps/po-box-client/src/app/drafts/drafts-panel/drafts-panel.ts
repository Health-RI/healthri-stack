import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Banner, Button } from '@health-ri/ui';
import type {
  CreatedTicket,
  DifficultyLevel,
  Draft,
  DraftReadiness,
  Template,
} from '../../core/chat.model';
import { ConversationService } from '../../core/conversation.service';
import { DRAFTS_SECTION_ID, draftCardId } from '../../core/draft-anchor';
import type { DraftHighlight } from '../../core/draft-changes';
import { DraftReadinessService } from '../../core/draft-readiness.service';
import { PageScroll } from '../../core/page-scroll';
import {
  DraftsOverviewService,
  type Readiness,
  type ReadinessState,
} from '../../core/drafts-overview.service';
import type { Product } from '../../core/product.model';
import { DifficultyMatrixService } from '../../core/difficulty-matrix.service';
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
  private readonly scroll = inject(PageScroll);
  protected readonly conversation = inject(ConversationService);

  readonly product = input.required<Product>();

  protected readonly templates = rxResource({ stream: () => this.templateService.list() });

  private readonly matrixService = inject(DifficultyMatrixService);
  protected readonly matrix = rxResource({ stream: () => this.matrixService.list() });

  /** The difficulty matrix's levels; empty until loaded, and while it cannot be (no points shown). */
  protected readonly levels = computed<DifficultyLevel[]>(() =>
    this.matrix.hasValue() ? this.matrix.value() : [],
  );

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
   * The server's last answer. Kept while a changed draft is checked again, so a card does not
   * blink back to "Checking" on every edit; `readinessState` marks it as the previous answer.
   */
  private readonly lastAnswer = linkedSignal<
    readonly DraftReadiness[] | undefined,
    readonly DraftReadiness[]
  >({
    source: () =>
      this.readiness.hasValue() && !this.readiness.isLoading() ? this.readiness.value() : undefined,
    computation: (answer, previous) => answer ?? previous?.value ?? [],
  });

  protected readonly readinessState = computed<ReadinessState>(() => {
    if (this.readiness.error() !== undefined) {
      return 'failed';
    }
    return this.readiness.isLoading() ? 'rechecking' : 'current';
  });

  private readonly currentReadiness = computed<Readiness>(() => ({
    checks: this.lastAnswer(),
    state: this.readinessState(),
  }));

  protected readonly overview = computed(() =>
    this.overviewService.build(
      this.conversation.drafts(),
      this.conversation.created(),
      this.currentReadiness(),
      this.available(),
    ),
  );

  /** The server's last readiness answer for one draft; see `readinessState` for how current. */
  protected readinessOf(draft: Draft): DraftReadiness | undefined {
    return this.lastAnswer().find((check) => check.id === draft.id);
  }

  protected recheckReadiness(): void {
    this.readiness.reload();
  }

  /** The element ids the overview and the reply's links jump to. */
  protected readonly cardId = draftCardId;
  protected readonly sectionId = DRAFTS_SECTION_ID;

  /** Brings a draft's card into view and moves focus to it, so the keyboard lands there too. */
  protected jumpTo(draftId: string): void {
    this.scroll.revealDraft(draftId);
  }

  /** What the latest reply did to this draft, if anything. */
  protected highlightOf(draft: Draft): DraftHighlight | undefined {
    return this.conversation.draftHighlights().get(draft.id);
  }

  protected templateOf(draft: Draft): Template | undefined {
    return this.available().find((template) => template.ticket_type === draft.ticket_type);
  }

  protected onCreated(draft: Draft, ticket: CreatedTicket): void {
    this.conversation.markCreated(draft.id, ticket);
  }
}
