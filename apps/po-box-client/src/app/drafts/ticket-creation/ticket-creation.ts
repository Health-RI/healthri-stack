import {
  Component,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { Banner, Button } from '@health-ri/ui';
import { errorMessage, isJiraNotConnected } from '../../core/api-error';
import type { CreatedTicket, Draft, EpicView } from '../../core/chat.model';
import { EpicService } from '../../core/epic.service';
import { JiraConnectionService } from '../../core/jira-connection.service';
import { SessionService } from '../../core/session.service';
import type { Product } from '../../core/product.model';
import { TicketService } from '../../core/ticket.service';
import { RecentEpics } from '../../core/recent-epics.service';
import { EpicPicker } from '../epic-picker/epic-picker';

/**
 * Turns one draft into a Jira ticket, in the order the person must see it: the epic (suggested by
 * the assistant, chosen by the person), then exactly what will be created and by whom, then the
 * button. Nothing is created until that last click; the server re-checks everything then. A
 * ticket is created as the person, so before any of that their Atlassian sign-in must be good.
 */
@Component({
  selector: 'pob-ticket-creation',
  imports: [Banner, Button, EpicPicker],
  templateUrl: './ticket-creation.html',
  styleUrl: './ticket-creation.scss',
})
export class TicketCreation {
  private readonly epicService = inject(EpicService);
  private readonly ticketService = inject(TicketService);
  protected readonly jira = inject(JiraConnectionService);
  private readonly session = inject(SessionService);
  private readonly recentEpics = inject(RecentEpics);

  readonly product = input.required<Product>();
  readonly draft = input.required<Draft>();

  readonly created = output<CreatedTicket>();

  /**
   * Whether the create step is open, or only its "Create in Jira…" button shows. A model, so the
   * card around it can lay out its other buttons to suit: beside the button, under the open step.
   */
  readonly open = model(false);
  /** The epic the person has chosen or accepted; nothing is created without one. */
  protected readonly epic = signal<EpicView | null>(null);
  protected readonly creating = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Reused across retries of one attempt, so a repeat request cannot make a second ticket. */
  private attemptKey: string | null = null;

  // Asked only once the person opens this and is signed in to Jira, and again if the draft changes
  // under them.
  protected readonly suggestion = rxResource({
    params: () =>
      this.open() && this.jira.connected()
        ? { productId: this.product().id, draft: this.draft() }
        : undefined,
    stream: ({ params }) => this.epicService.suggest(params.productId, params.draft),
  });

  protected readonly preview = rxResource({
    params: () =>
      this.open() && this.jira.connected()
        ? { productId: this.product().id, draft: this.draft(), epicKey: this.epic()?.key ?? null }
        : undefined,
    stream: ({ params }) =>
      this.ticketService.preview(params.productId, params.draft, params.epicKey),
  });

  constructor() {
    // A sign-in that ended while this was open: ask again, which brings the sign-in step back.
    effect(() => {
      if (isJiraNotConnected(this.preview.error()) || isJiraNotConnected(this.suggestion.error())) {
        untracked(() => {
          this.jira.reload();
        });
      }
    });
  }

  /**
   * The epic this product's last ticket went under, offered beside the suggestion. Not offered
   * when it is the suggestion: one button for the same epic is enough. Not offered while the
   * suggestion is still loading either: it could turn out to be the same epic, and a line that
   * appears and then vanishes under the pointer invites a click on the wrong button.
   */
  protected readonly lastUsed = computed(() => {
    if (this.suggestion.isLoading()) {
      return undefined;
    }
    const last = this.recentEpics.lastUsed(this.product().id);
    const suggested = this.suggestion.value()?.epic;
    return last !== undefined && last.key !== suggested?.key ? last : undefined;
  });

  /** Closes the create step without creating anything, back to the button that opened it. */
  protected cancel(): void {
    this.open.set(false);
    this.epic.set(null);
    this.error.set(null);
  }

  protected signIn(): void {
    this.session.login();
  }

  protected chooseEpic(epic: EpicView | null): void {
    this.epic.set(epic);
    this.error.set(null);
  }

  protected async create(): Promise<void> {
    const epic = this.epic();
    if (epic === null || this.creating()) {
      return;
    }
    this.creating.set(true);
    this.error.set(null);
    this.attemptKey ??= this.ticketService.newAttemptKey();
    try {
      const ticket = await firstValueFrom(
        this.ticketService.create(this.product().id, this.draft(), epic.key, this.attemptKey),
      );
      this.recentEpics.remember(this.product().id, epic);
      this.created.emit(ticket);
    } catch (error) {
      if (isJiraNotConnected(error)) {
        this.jira.reload();
      }
      this.error.set(errorMessage(error));
    } finally {
      this.creating.set(false);
    }
  }
}
