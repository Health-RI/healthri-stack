import { Service, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { errorMessage, isSessionEnded, personalDataHold } from './api-error';
import type {
  ChatMessage,
  CreatedTicket,
  Draft,
  MessageSource,
  PersonalDataKind,
  Question,
  TokenUsage,
} from './chat.model';
import { STORY_TICKET_TYPE } from './chat.model';
import { ChatService } from './chat.service';
import { type Answer, Clarification } from './clarification.service';
import { ContextService } from './context.service';
import { ConversationStorage, type OutgoingMessage } from './conversation-storage';
import { type DraftChangeKind, type DraftHighlight, DraftChanges } from './draft-changes';
import type { HoldWhere } from './personal-data';
import { type TokenTally, type Tokens, TokenUsageService } from './token-usage.service';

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
  /**
   * Where the held text came from: the message box, or the answers to the assistant's questions.
   * The panel clears the box after sending only a message that came from it, so confirming held
   * answers never wipes what the person had half-typed in the box.
   */
  source: MessageSource;
}

/** The draft discarded last, and where it stood, so discarding it can be undone. */
export interface DiscardedDraft {
  draft: Draft;
  index: number;
  /** The Jira ticket it had become, if it had, so undoing puts that record back too. */
  created?: CreatedTicket;
  /** What the conversation had cost for it in tokens, so undoing puts that back too. */
  tokens?: Tokens;
}

/** What the person is told when the session ended under a message they sent. */
export const SESSION_ENDED_MESSAGE =
  'Your session has ended. Your message is kept: sign in again and it is sent.';

/**
 * That a reply arrived, and which messages it brought. `seq` counts replies over the life of the
 * page (it does not restart with a new conversation), so every arrival is a new value, even of a
 * reply that changed the same drafts as the one before. What the reply did to the drafts is kept
 * apart (`draftHighlights`), so editing a draft afterwards is not mistaken for another arrival.
 */
export interface LastReply {
  seq: number;
  /** The index in `messages` of the first message this exchange added (the person's own). */
  firstNewMessage: number;
}

/** A draft the latest reply added or changed, as it is now. */
export interface ChangedDraft {
  draft: Draft;
  kind: DraftChangeKind;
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
  private readonly clarification = inject(Clarification);
  private readonly draftChanges = inject(DraftChanges);
  private readonly tokenUsage = inject(TokenUsageService);
  private replies = 0;
  /**
   * Which conversation is on screen: counts up each time one is opened or cleared. A reply is
   * written only into the conversation it was asked from; one that comes back after the person
   * started over or went to another product is dropped, not added to the new conversation.
   */
  private conversation = 0;

  private readonly productId = signal<string | null>(null);
  /**
   * The message sent whose answer has not come back. It stays in the browser's storage until it
   * does, so that when the session ends under it (the server was stopped while idle, and forgot
   * every session) the message survives the trip to Atlassian and is sent again on return.
   */
  private pending: OutgoingMessage | null = null;

  /**
   * What is in the message box. It lives here, not in the panel, so it is kept in the browser as
   * it is typed and survives leaving the page to sign in.
   */
  readonly composer = signal('');
  /**
   * Whether the last send failed because the session had ended: the message is kept and sent
   * after signing in, and the page asks for that.
   */
  readonly signInNeeded = signal(false);

  readonly messages = signal<ChatMessage[]>([]);
  readonly drafts = signal<Draft[]>([]);
  /**
   * What the assistant asked in its latest reply, with answers to pick from. They belong to that
   * reply only: whatever the person sends next (their answers or a message of their own) replaces
   * them with whatever the assistant asks then.
   */
  readonly questions = signal<Question[]>([]);
  /** The tickets already created from drafts, by draft id. */
  readonly created = signal<Record<string, CreatedTicket>>({});
  /**
   * What the conversation has cost in model tokens, per draft: sent along when a ticket is created
   * so the server's ticket log can say roughly what a ticket cost. Approximate by design.
   */
  private readonly tally = signal<TokenTally>(this.tokenUsage.emptyTally());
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
   * The draft the person discarded last, until they undo it or do something else (send a
   * message, discard another, start over). Discarding takes one click, so it must be as easy to
   * take back; it is kept in memory only, as it is meant for the moment right after the click.
   */
  readonly discarded = signal<DiscardedDraft | null>(null);
  /**
   * What the latest reply brought, until the next one (or until the person leaves or starts over).
   * Kept in memory only: after a reload nothing is new any more.
   */
  readonly lastReply = signal<LastReply | null>(null);
  /** What the latest reply did to each draft it added or changed, by draft id. */
  private readonly replyChanges = signal<ReadonlyMap<string, DraftChangeKind>>(new Map());

  /** For each draft the latest reply added or changed: what it did, and which reply that was. */
  readonly draftHighlights = computed<ReadonlyMap<string, DraftHighlight>>(() => {
    const seq = this.lastReply()?.seq ?? 0;
    return new Map([...this.replyChanges()].map(([id, kind]) => [id, { kind, seq }] as const));
  });

  /** The drafts the latest reply added or changed, as they are now, in the drafts' order. */
  readonly changedDrafts = computed<ChangedDraft[]>(() => {
    const changes = this.replyChanges();
    return this.drafts().flatMap((draft) => {
      const kind = changes.get(draft.id);
      return kind === undefined ? [] : [{ draft, kind }];
    });
  });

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
    this.conversation++;
    this.productId.set(productId);
    const stored = this.storage.load(productId);
    this.pending = stored?.outbox ?? null;
    this.composer.set(this.storage.loadComposer(productId));
    this.signInNeeded.set(false);
    this.messages.set(stored?.messages ?? []);
    this.drafts.set(stored?.drafts ?? []);
    this.questions.set(stored?.questions ?? []);
    this.created.set(stored?.created ?? {});
    this.tally.set(stored?.usage ?? this.tokenUsage.emptyTally());
    this.sending.set(false);
    this.error.set(null);
    this.held.set(null);
    this.editing.set(new Set());
    this.discarded.set(null);
    this.forgetReply();
    const ready = this.context.ensureReady(productId);
    const unsent = this.pending;
    if (unsent !== null) {
      void ready.then(() => this.resend(productId, unsent));
    }
  }

  /** Sets what is in the message box, and keeps it in the browser. */
  setComposer(text: string): void {
    this.composer.set(text);
    const productId = this.productId();
    if (productId !== null) {
      this.storage.saveComposer(productId, text);
    }
  }

  /**
   * Sends again a message whose answer never came, as when the person has just signed in again
   * after the session ended under it. Only if it is still the message waiting for this product:
   * the person may have left, or started over, while the text was being got ready.
   */
  private async resend(productId: string, unsent: OutgoingMessage): Promise<void> {
    if (this.productId() === productId && this.pending?.id === unsent.id && !this.sending()) {
      await this.deliver(unsent, false);
    }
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
  async send(
    text: string,
    acknowledgePersonalData = false,
    source: MessageSource = 'box',
  ): Promise<boolean> {
    if (!this.canSend(text)) {
      return false;
    }
    return this.deliver(
      { id: crypto.randomUUID(), text: text.trim(), source },
      acknowledgePersonalData,
    );
  }

  /**
   * Whether `send` would send this text now, rather than refuse it: there is something to send,
   * nothing else is on its way, the conversation has room, no draft is open for editing and the
   * product's text is ready.
   */
  canSend(text: string): boolean {
    return (
      this.productId() !== null &&
      text.trim() !== '' &&
      !this.sending() &&
      !this.full() &&
      !this.isEditing() &&
      !this.contextBuilding()
    );
  }

  /** Whether `answer` would send these answers now: at least one question has an answer. */
  canAnswer(answers: readonly Answer[]): boolean {
    const questions = this.questions();
    return (
      questions.length > 0 &&
      this.clarification.anyAnswered(answers) &&
      this.canSend(this.clarification.compose(questions, answers))
    );
  }

  /** Whether `sendHeld` would send the held message now. */
  canSendHeld(): boolean {
    const held = this.held();
    return held !== null && this.canSend(held.text);
  }

  /**
   * Sends one message and, once the server has answered, adds it and the reply to the conversation.
   * Until then the message is in the browser's storage (`pending`): a failure other than the
   * session ending drops it from there (the person still has the words, in the box or the held
   * warning, and decides what to do), and the session ending keeps it for a resend after signing in.
   */
  private async deliver(
    outgoing: OutgoingMessage,
    acknowledgePersonalData: boolean,
  ): Promise<boolean> {
    const productId = this.productId();
    if (productId === null) {
      return false;
    }
    const conversation = this.conversation;
    this.sending.set(true);
    this.error.set(null);
    this.held.set(null);
    this.discarded.set(null);
    this.signInNeeded.set(false);
    const messages: ChatMessage[] = [...this.messages(), { role: 'user', content: outgoing.text }];
    this.pending = outgoing;
    this.persist();
    try {
      const response = await firstValueFrom(
        this.chat.send({
          product_id: productId,
          messages,
          drafts: this.drafts(),
          acknowledge_personal_data: acknowledgePersonalData,
        }),
      );
      if (conversation !== this.conversation) {
        return false;
      }
      this.pending = null;
      this.replyChanges.set(this.draftChanges.between(this.drafts(), response.drafts));
      this.lastReply.set({ seq: ++this.replies, firstNewMessage: messages.length - 1 });
      this.messages.set([...messages, { role: 'assistant', content: response.reply }]);
      this.drafts.set(response.drafts);
      this.questions.set(response.questions);
      // A draft that is already a ticket has had what it will cost; the reply was for the others.
      this.tally.update((tally) =>
        this.tokenUsage.spend(
          tally,
          response.drafts.map((draft) => draft.id).filter((id) => !(id in this.created())),
          response.usage,
        ),
      );
      this.persist();
      // Only what was sent leaves the box: whatever was typed since is the person's next message.
      if (outgoing.source === 'box' && this.composer().trim() === outgoing.text) {
        this.setComposer('');
      }
      return true;
    } catch (error) {
      if (conversation !== this.conversation) {
        return false;
      }
      if (isSessionEnded(error)) {
        this.error.set(SESSION_ENDED_MESSAGE);
        this.signInNeeded.set(true);
      } else {
        this.pending = null;
        this.persist();
        const hold = personalDataHold(error);
        if (hold === null) {
          this.error.set(errorMessage(error));
        } else {
          this.held.set({ text: outgoing.text, ...hold, source: outgoing.source });
        }
      }
      return false;
    } finally {
      // A conversation opened or cleared since then has its own `sending`, set by open or reset.
      if (conversation === this.conversation) {
        this.sending.set(false);
      }
    }
  }

  /**
   * Sends the person's answers to the assistant's latest questions, as one message that repeats
   * each question with its answer (see `Clarification`). Nothing is sent when no question has an
   * answer: to skip them all, the person writes a message of their own instead.
   */
  async answer(answers: readonly Answer[]): Promise<boolean> {
    if (!this.canAnswer(answers)) {
      return false;
    }
    return this.send(this.clarification.compose(this.questions(), answers), false, 'answers');
  }

  /** Sends the held message after all: the person has seen what it was flagged for. */
  async sendHeld(): Promise<boolean> {
    const held = this.held();
    return held === null ? false : this.send(held.text, true, held.source);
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

  /** What the conversation has cost for the draft in tokens, or `null` when nothing was counted. */
  usageOf(draftId: string): Tokens | null {
    return this.tokenUsage.of(this.tally(), draftId);
  }

  /** Counts a call made for one draft (the epic suggestion) towards that draft's cost. */
  spendOnDraft(draftId: string, usage: TokenUsage): void {
    this.tally.update((tally) => this.tokenUsage.spendOn(tally, draftId, usage));
    this.persist();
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
    this.forgetChange(edited.id);
    this.persist();
  }

  /**
   * Flags a draft as to be refined, or clears the flag. Not an edit: the draft stays as it is
   * otherwise, so an open editor and the highlight of the reply that changed the draft are left
   * alone. The flag is kept with the draft and goes to the server with it.
   */
  setToBeRefined(draftId: string, toBeRefined: boolean): void {
    this.drafts.update((drafts) =>
      drafts.map((draft) =>
        draft.id === draftId ? { ...draft, to_be_refined: toBeRefined } : draft,
      ),
    );
    this.persist();
  }

  /**
   * Sets a story's points to a value the person picked. The assistant's reason goes: it justified
   * the value the assistant chose, not this one, and a draft without a reason is how the server
   * knows the assistant must leave the points alone. Not an edit, like the flag above, and only a
   * story has points.
   */
  setStoryPoints(draftId: string, value: number): void {
    this.drafts.update((drafts) =>
      drafts.map((draft) =>
        draft.id === draftId && draft.ticket_type === STORY_TICKET_TYPE
          ? { ...draft, story_points: { value } }
          : draft,
      ),
    );
    this.persist();
  }

  removeDraft(draftId: string): void {
    const index = this.drafts().findIndex((draft) => draft.id === draftId);
    const draft = this.drafts().at(index);
    if (index === -1 || draft === undefined) {
      return;
    }
    const created = Object.entries(this.created()).find(([id]) => id === draftId)?.[1];
    this.discarded.set({ draft, index, created, tokens: this.usageOf(draftId) ?? undefined });
    this.tally.update((tally) => this.tokenUsage.forget(tally, draftId));
    this.forgetChange(draftId);
    this.setEditing(draftId, false);
    this.drafts.update((drafts) => drafts.filter((draft) => draft.id !== draftId));
    this.created.update((created) =>
      Object.fromEntries(Object.entries(created).filter(([id]) => id !== draftId)),
    );
    this.persist();
  }

  /** Puts the draft discarded last back where it was. */
  undoDiscard(): void {
    const discarded = this.discarded();
    if (discarded === null) {
      return;
    }
    this.drafts.update((drafts) => {
      const next = [...drafts];
      next.splice(Math.min(discarded.index, next.length), 0, discarded.draft);
      return next;
    });
    const created = discarded.created;
    if (created !== undefined) {
      this.created.update((tickets) => ({ ...tickets, [discarded.draft.id]: created }));
    }
    const tokens = discarded.tokens;
    if (tokens !== undefined) {
      this.tally.update((tally) => this.tokenUsage.spendOn(tally, discarded.draft.id, tokens));
    }
    this.discarded.set(null);
    this.persist();
  }

  /** Forgets the conversation and its drafts, here and in the browser's storage. */
  reset(): void {
    this.conversation++;
    const productId = this.productId();
    this.messages.set([]);
    this.drafts.set([]);
    this.questions.set([]);
    this.created.set({});
    this.tally.set(this.tokenUsage.emptyTally());
    this.error.set(null);
    this.held.set(null);
    this.editing.set(new Set());
    this.discarded.set(null);
    this.pending = null;
    this.composer.set('');
    this.signInNeeded.set(false);
    // A reply still on its way belongs to the conversation just cleared, and is dropped.
    this.sending.set(false);
    this.forgetReply();
    if (productId !== null) {
      this.storage.clear(productId);
      // Starting over is a new chat: it checks the repository again if a day has passed.
      void this.context.ensureReady(productId);
    }
  }

  /**
   * Drops a draft from what the latest reply changed: once the person edits or discards it, a
   * "New" or "Updated" mark on it would describe the assistant's version, not what is there.
   */
  private forgetChange(draftId: string): void {
    this.replyChanges.update((changes) => new Map([...changes].filter(([id]) => id !== draftId)));
  }

  /** Nothing is new any more: the conversation was opened afresh or cleared. */
  private forgetReply(): void {
    this.lastReply.set(null);
    this.replyChanges.set(new Map());
  }

  private persist(): void {
    const productId = this.productId();
    if (productId !== null) {
      this.storage.save(productId, {
        messages: this.messages(),
        drafts: this.drafts(),
        questions: this.questions(),
        created: this.created(),
        usage: this.tally(),
        ...(this.pending === null ? {} : { outbox: this.pending }),
      });
    }
  }
}
