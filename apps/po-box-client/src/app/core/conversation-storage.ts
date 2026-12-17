import { inject, Service } from '@angular/core';
import type { ChatMessage, CreatedTicket, Draft, MessageSource, Question } from './chat.model';
import { LocalStorageService } from './local-storage.service';
import { MAX_REPORTED_TOKENS, type TokenTally } from './token-usage.service';

/**
 * A message on its way to the assistant. It is stored before it is sent and dropped only once the
 * server has answered it, so a send the server could not accept (the session ended) is not lost.
 */
export interface OutgoingMessage {
  /** Made by the client for this one message, so it is always the same message that is resent. */
  id: string;
  text: string;
  source: MessageSource;
}

/** Everything of one conversation that survives a reload: it stays in this browser and nowhere else. */
export interface StoredConversation {
  messages: ChatMessage[];
  drafts: Draft[];
  /**
   * The questions of the assistant's latest reply, still to be answered. Optional, because a
   * conversation stored before PO Box asked questions has none.
   */
  questions?: Question[];
  /** The Jira tickets already made from drafts, by draft id, so a draft is never created twice. */
  created: Record<string, CreatedTicket>;
  /**
   * What the conversation has cost in model tokens, per draft, to send along when a ticket is
   * created. Optional, because a conversation stored before PO Box counted tokens has none.
   */
  usage?: TokenTally;
  /**
   * The message sent whose answer has not come back. It is in the same record as the messages,
   * so one write both adds the answered message to the conversation and drops it from here: a
   * message is never in both, which is what keeps a resend from adding it twice.
   */
  outbox?: OutgoingMessage;
}

const KEY_PREFIX = 'pob.conversation.';
/** The message box's text, apart from the conversation: it changes on every key press. */
const COMPOSER_PREFIX = 'pob.composer.';

/** The counts a stored tally holds for each draft, named as the API names them. */
const TOKEN_KINDS = [
  'input_tokens',
  'output_tokens',
  'cache_creation_input_tokens',
  'cache_read_input_tokens',
] as const;

const MESSAGE_SOURCES: readonly string[] = ['box', 'answers'] satisfies MessageSource[];

/** Whether `value` is an outgoing message: a stored one may be from anywhere. */
function isOutgoing(value: unknown): value is OutgoingMessage {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Partial<OutgoingMessage>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.text === 'string' &&
    typeof candidate.source === 'string' &&
    MESSAGE_SOURCES.includes(candidate.source)
  );
}

/** Whether `value` is a question the questions form can show: a stored one may be from anywhere. */
function isQuestion(value: unknown): value is Question {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Partial<Question>;
  return (
    typeof candidate.question === 'string' &&
    Array.isArray(candidate.options) &&
    candidate.options.every((option) => typeof option === 'string') &&
    typeof candidate.multi_select === 'boolean'
  );
}

/** Whether `value` is a count of tokens: a stored one may be from anywhere. */
function isTokens(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const counts = new Map(Object.entries(value));
  return TOKEN_KINDS.every((kind) => {
    const count = counts.get(kind);
    // A whole number the server will take: it refuses a fraction, and a count beyond the maximum.
    return (
      typeof count === 'number' &&
      Number.isInteger(count) &&
      count >= 0 &&
      count <= MAX_REPORTED_TOKENS
    );
  });
}

/** Whether `value` is a stored tally of tokens per draft. */
function isTally(value: unknown): value is TokenTally {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Partial<TokenTally>;
  return (
    isTokens(candidate.unassigned) &&
    typeof candidate.drafts === 'object' &&
    candidate.drafts !== null &&
    Object.values(candidate.drafts).every(isTokens)
  );
}

/**
 * Whether `value` is a stored conversation. A record that fails is ignored as a whole rather than
 * half-loaded: a malformed question would otherwise break the chat panel on every reload.
 */
function isStored(value: unknown): value is StoredConversation {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Partial<StoredConversation>;
  return (
    Array.isArray(candidate.messages) &&
    Array.isArray(candidate.drafts) &&
    (candidate.questions === undefined ||
      (Array.isArray(candidate.questions) && candidate.questions.every(isQuestion))) &&
    (candidate.outbox === undefined || isOutgoing(candidate.outbox)) &&
    typeof candidate.created === 'object' &&
    candidate.created !== null
  );
}

/**
 * Keeps a conversation per product in the browser's storage. Drafts are browser-only by decision
 * (see `docs/po-box.md`): the server stores none, so clearing site data clears them. This names
 * the keys and checks what comes back; `LocalStorageService` reaches the storage, and answers as
 * if it were empty when it cannot, so PO Box works, without remembering, when it fails.
 */
@Service()
export class ConversationStorage {
  private readonly storage = inject(LocalStorageService);

  load(productId: string): StoredConversation | null {
    const text = this.storage.getItem(KEY_PREFIX + productId);
    if (text === null) {
      return null;
    }
    try {
      const parsed: unknown = JSON.parse(text);
      if (!isStored(parsed)) {
        return null;
      }
      // The token count is an approximation that only rides along with a ticket. A bad one is
      // dropped (the conversation then counts from zero) and never costs the person the messages
      // and drafts stored beside it.
      if (parsed.usage !== undefined && !isTally(parsed.usage)) {
        return { ...parsed, usage: undefined };
      }
      return parsed;
    } catch {
      return null;
    }
  }

  save(productId: string, conversation: StoredConversation): void {
    this.storage.setItem(KEY_PREFIX + productId, JSON.stringify(conversation));
  }

  /** What was in the message box last time, or an empty string. */
  loadComposer(productId: string): string {
    return this.storage.getItem(COMPOSER_PREFIX + productId) ?? '';
  }

  /** Remembers the message box's text; an empty box is not kept. */
  saveComposer(productId: string, text: string): void {
    if (text === '') {
      this.storage.removeItem(COMPOSER_PREFIX + productId);
    } else {
      this.storage.setItem(COMPOSER_PREFIX + productId, text);
    }
  }

  /** Forgets the conversation and the message box's text. */
  clear(productId: string): void {
    this.storage.removeItem(KEY_PREFIX + productId);
    this.storage.removeItem(COMPOSER_PREFIX + productId);
  }
}
