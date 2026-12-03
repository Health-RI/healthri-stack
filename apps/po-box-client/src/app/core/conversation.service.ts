import { Service, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { errorMessage, personalDataHold } from './api-error';
import type { ChatMessage, CreatedTicket, Draft, PersonalDataKind } from './chat.model';
import { ChatService } from './chat.service';
import { ContextService } from './context.service';
import { ConversationStorage } from './conversation-storage';
import type { HoldWhere } from './personal-data';

/**
 * The most messages the server accepts in one conversation (`MAX_MESSAGES` in `po-box-server`'s
 * `chat.rs`). Past it the person starts over; the server would refuse the request anyway, so
 * this only avoids sending one that cannot work.
 */
export const MAX_MESSAGES = 40;

/** The longest message the server accepts (`MAX_MESSAGE_CHARS` in `chat.rs`). */
export const MAX_MESSAGE_CHARS = 8000;

/**
 * A message the server held back because it, or a draft, looks like it contains personal data.
 * `inMessage` and `draftIds` say which.
 */
export interface HeldMessage extends HoldWhere {
  text: string;
  kinds: PersonalDataKind[];
}

/**
 * The conversation with the assistant about one product, and the drafts it produces.
 *
 * The server keeps nothing between turns, so this holds the whole conversation, sends all of it
 * with each message, and replaces the drafts with what comes back. It is also what remembers
 * the conversation across reloads (browser-only, through `ConversationStorage`).
 */
@Service()
export class ConversationService {
  private readonly chat = inject(ChatService);
  private readonly storage = inject(ConversationStorage);
  private readonly context = inject(ContextService);

  private readonly productId = signal<string | null>(null);

  readonly messages = signal<ChatMessage[]>([]);
  readonly drafts = signal<Draft[]>([]);
  /** The tickets already created from drafts, by draft id. */
  readonly created = signal<Record<string, CreatedTicket>>({});
  readonly sending = signal(false);
  /** Why the last message could not be sent, for the person to read; cleared by the next send. */
  readonly error = signal<string | null>(null);
  /**
   * The message the server did not send on because it may hold personal data, until the person
   * edits it or confirms. Nothing was sent to the assistant while this is set.
   */
  readonly held = signal<HeldMessage | null>(null);
  /**
   * The drafts the person has open for editing. While any is, nothing is sent: the assistant must
   * work from the saved draft, not from a version that is about to change under it.
   */
  readonly editing = signal<ReadonlySet<string>>(new Set());
  readonly isEditing = computed(() => this.editing().size > 0);

  /**
   * Whether the server is making the product's text from its repository. A first message waits
   * until it is done, so the assistant never answers from the old text.
   */
  readonly contextBuilding = this.context.building.asReadonly();

  /** Whether one more message would go past what the server accepts. */
  readonly full = computed(() => this.messages().length + 1 > MAX_MESSAGES);

  /**
   * Switches to a product's conversation, restoring what this browser remembers of it, and has the
   * server get the product's text ready (a chat opening is what makes it check the repository).
   */
  open(productId: string): void {
    this.productId.set(productId);
    const stored = this.storage.load(productId);
    this.messages.set(stored?.messages ?? []);
    this.drafts.set(stored?.drafts ?? []);
    this.created.set(stored?.created ?? {});
    this.sending.set(false);
    this.error.set(null);
    this.held.set(null);
    this.editing.set(new Set());
    void this.context.ensureReady(productId);
  }

  /** The person left the product's page: stops waiting for its text. */
  close(): void {
    this.context.stop();
  }

  /**
   * Sends what the person wrote. Resolves to whether it went through: when it did not, nothing
   * was added to the conversation (so the person can try the same words again) and `error` says
   * why, or `held` says the message looks like it holds personal data and needs confirming.
   * `acknowledgePersonalData` is that confirmation: the person has been told and sends it anyway.
   */
  async send(text: string, acknowledgePersonalData = false): Promise<boolean> {
    const productId = this.productId();
    const trimmed = text.trim();
    if (
      productId === null ||
      trimmed === '' ||
      this.sending() ||
      this.full() ||
      this.isEditing() ||
      this.contextBuilding()
    ) {
      return false;
    }
    this.sending.set(true);
    this.error.set(null);
    this.held.set(null);
    const messages: ChatMessage[] = [...this.messages(), { role: 'user', content: trimmed }];
    try {
      const response = await firstValueFrom(
        this.chat.send({
          product_id: productId,
          messages,
          drafts: this.drafts(),
          acknowledge_personal_data: acknowledgePersonalData,
        }),
      );
      this.messages.set([...messages, { role: 'assistant', content: response.reply }]);
      this.drafts.set(response.drafts);
      this.persist();
      return true;
    } catch (error) {
      const hold = personalDataHold(error);
      if (hold === null) {
        this.error.set(errorMessage(error));
      } else {
        this.held.set({ text: trimmed, ...hold });
      }
      return false;
    } finally {
      this.sending.set(false);
    }
  }

  /** Sends the held message after all: the person has seen what it was flagged for. */
  async sendHeld(): Promise<boolean> {
    const held = this.held();
    return held === null ? false : this.send(held.text, true);
  }

  /** Drops the held message, so the person can edit it. */
  dismissHeld(): void {
    this.held.set(null);
  }

  /**
   * Opens for editing the drafts the request was held back for, and drops the hold, so the person
   * lands in the draft that holds the data instead of having to find it. A draft that already
   * became a Jira ticket cannot be edited and is skipped.
   */
  editHeldDrafts(): void {
    const held = this.held();
    if (held === null) {
      return;
    }
    const editable = held.draftIds.filter(
      (id) => this.drafts().some((draft) => draft.id === id) && !(id in this.created()),
    );
    this.editing.update((open) => new Set([...open, ...editable]));
    this.held.set(null);
  }

  /** Records that a draft became a Jira ticket, so it cannot be created again. */
  markCreated(draftId: string, ticket: CreatedTicket): void {
    this.created.update((created) => ({ ...created, [draftId]: ticket }));
    this.persist();
  }

  /** Marks a draft as open for editing, or as no longer open (saved or cancelled). */
  setEditing(draftId: string, editing: boolean): void {
    this.editing.update((open) => {
      const next = new Set(open);
      if (editing) {
        next.add(draftId);
      } else {
        next.delete(draftId);
      }
      return next;
    });
  }

  /**
   * Replaces a draft with the version the person edited by hand. From the next message on, the
   * assistant receives this text (the server sends the drafts it is given), so it continues
   * from the edit rather than from what it wrote.
   */
  updateDraft(edited: Draft): void {
    this.drafts.update((drafts) =>
      drafts.map((draft) => (draft.id === edited.id ? edited : draft)),
    );
    this.setEditing(edited.id, false);
    this.persist();
  }

  removeDraft(draftId: string): void {
    this.setEditing(draftId, false);
    this.drafts.update((drafts) => drafts.filter((draft) => draft.id !== draftId));
    this.created.update((created) =>
      Object.fromEntries(Object.entries(created).filter(([id]) => id !== draftId)),
    );
    this.persist();
  }

  /** Forgets the conversation and its drafts, here and in the browser's storage. */
  reset(): void {
    const productId = this.productId();
    this.messages.set([]);
    this.drafts.set([]);
    this.created.set({});
    this.error.set(null);
    this.held.set(null);
    this.editing.set(new Set());
    if (productId !== null) {
      this.storage.clear(productId);
      // Starting over is a new chat: it checks the repository again if a day has passed.
      void this.context.ensureReady(productId);
    }
  }

  private persist(): void {
    const productId = this.productId();
    if (productId !== null) {
      this.storage.save(productId, {
        messages: this.messages(),
        drafts: this.drafts(),
        created: this.created(),
      });
    }
  }
}
