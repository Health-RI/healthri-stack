import { Component, inject, input, output, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { Banner, Button } from '@health-ri/ui';
import { errorMessage } from '../../core/api-error';
import type { CreatedTicket, Draft, EpicView } from '../../core/chat.model';
import { EpicService } from '../../core/epic.service';
import type { Product } from '../../core/product.model';
import { TicketService } from '../../core/ticket.service';
import { EpicPicker } from '../epic-picker/epic-picker';

/**
 * Turns one draft into a Jira ticket, in the order the person must see it: the epic (suggested by
 * the assistant, chosen by the person), then exactly what will be created and by whom, then the
 * button. Nothing is created until that last click; the server re-checks everything then.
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

  readonly product = input.required<Product>();
  readonly draft = input.required<Draft>();

  readonly created = output<CreatedTicket>();

  protected readonly open = signal(false);
  /** The epic the person has chosen or accepted; nothing is created without one. */
  protected readonly epic = signal<EpicView | null>(null);
  protected readonly creating = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Reused across retries of one attempt, so a repeat request cannot make a second ticket. */
  private attemptKey: string | null = null;

  // Asked only once the person opens this, and again if the draft changes under them.
  protected readonly suggestion = rxResource({
    params: () => (this.open() ? { productId: this.product().id, draft: this.draft() } : undefined),
    stream: ({ params }) => this.epicService.suggest(params.productId, params.draft),
  });

  protected readonly preview = rxResource({
    params: () =>
      this.open()
        ? { productId: this.product().id, draft: this.draft(), epicKey: this.epic()?.key ?? null }
        : undefined,
    stream: ({ params }) =>
      this.ticketService.preview(params.productId, params.draft, params.epicKey),
  });

  protected chooseEpic(epic: EpicView | null): void {
    this.epic.set(epic);
    this.error.set(null);
  }

  protected async create(): Promise<void> {
    const epicKey = this.epic()?.key;
    if (epicKey === undefined || this.creating()) {
      return;
    }
    this.creating.set(true);
    this.error.set(null);
    this.attemptKey ??= this.ticketService.newAttemptKey();
    try {
      const ticket = await firstValueFrom(
        this.ticketService.create(this.product().id, this.draft(), epicKey, this.attemptKey),
      );
      this.created.emit(ticket);
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.creating.set(false);
    }
  }
}
