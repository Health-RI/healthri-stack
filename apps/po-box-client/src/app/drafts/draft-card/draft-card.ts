import { Component, computed, inject, input, output, signal } from '@angular/core';
import { Banner, Button, Select } from '@health-ri/ui';
import { STORY_TICKET_TYPE } from '../../core/chat.model';
import type {
  CreatedTicket,
  DifficultyLevel,
  Draft,
  DraftReadiness,
  FieldSpec,
  Template,
} from '../../core/chat.model';
import { DifficultyMatrixService } from '../../core/difficulty-matrix.service';
import { DRAFT_CHANGE_LABELS, type DraftHighlight } from '../../core/draft-changes';
import type { ReadinessState } from '../../core/drafts-overview.service';
import type { Product } from '../../core/product.model';
import { DraftEditor } from '../draft-editor/draft-editor';
import { PointsInfo } from '../points-info/points-info';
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
  imports: [Banner, Button, DraftEditor, PointsInfo, Select, TicketCreation],
  templateUrl: './draft-card.html',
  styleUrl: './draft-card.scss',
})
export class DraftCard {
  readonly product = input.required<Product>();
  readonly draft = input.required<Draft>();
  readonly template = input.required<Template>();
  /** The Jira ticket this draft already became, if it did. */
  readonly created = input<CreatedTicket>();
  /**
   * Whether the server finds the draft ready to create, and what is missing; absent while it has
   * not answered for the draft as it is now.
   */
  readonly readiness = input<DraftReadiness>();
  /**
   * Whether `readiness` is about the draft as it is (`current`), the previous answer while a
   * change is rechecked (`rechecking`), or whether the last check failed (`failed`).
   */
  readonly readinessState = input<ReadinessState>('current');
  /**
   * What the assistant's latest reply did to this draft (added or changed it), and which reply that
   * was, so the card highlights itself again for each reply that changes it; absent when neither.
   */
  readonly highlight = input<DraftHighlight>();
  protected readonly changeLabels = DRAFT_CHANGE_LABELS;
  /** The levels of the difficulty matrix, for a story's points; empty until they have loaded. */
  readonly difficulty = input<readonly DifficultyLevel[]>([]);

  private readonly matrix = inject(DifficultyMatrixService);

  /** Whether this is a story, and the matrix is here: only then are story points shown. */
  protected readonly hasPoints = computed(
    () => this.draft().ticket_type === STORY_TICKET_TYPE && this.difficulty().length > 0,
  );
  protected readonly currentPoints = computed(() => this.draft().story_points?.value);
  protected readonly pointsOptions = computed(() =>
    this.matrix.options(this.difficulty(), this.currentPoints()),
  );
  /** The points as they read in Jira once the draft is created, such as "3". */
  protected readonly pointsText = computed(
    () => this.pointsOptions().find((option) => option.value === this.currentPoints())?.label,
  );
  /** Ties the picker to its label; unique per draft, as several cards share the page. */
  protected readonly pointsId = computed(() => `story-points-${this.draft().id}`);

  readonly ticketCreated = output<CreatedTicket>();
  readonly removed = output();
  /** The person wants readiness checked again after a check failed. */
  readonly recheck = output();
  /** The person saved their own version of the draft. */
  readonly edited = output<Draft>();
  /**
   * The person ticked or cleared "To be refined with Implementation Team" in the create step; not
   * an edit, so it needs no Save.
   */
  readonly toBeRefinedChanged = output<boolean>();
  /** The person picked another value for a story's points; not an edit, so it needs no Save. */
  readonly storyPointsChanged = output<number>();
  /** The editor was opened (`true`) or closed, by saving or cancelling (`false`). */
  readonly editingChanged = output<boolean>();

  /**
   * Whether the editor is open in place of the read-only view. The card does not decide this
   * itself: the conversation holds which drafts are open, so that something other than this
   * card's own button (the personal-data warning) can open one. The card asks through
   * `editingChanged` and shows what it is told.
   */
  readonly editing = input(false);

  /**
   * Whether a draft already in Jira shows its fields. Folded by default: once created, what
   * matters is the Jira key, and a long column of finished tickets buries the ones still to do.
   */
  protected readonly showSent = signal(false);

  /** Whether the create step is open, which decides where the Discard button goes. */
  protected readonly creationOpen = signal(false);

  protected startEditing(): void {
    this.editingChanged.emit(true);
  }

  protected stopEditing(): void {
    this.editingChanged.emit(false);
  }

  protected pickPoints(event: Event): void {
    this.storyPointsChanged.emit(Number((event.target as HTMLSelectElement).value));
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
