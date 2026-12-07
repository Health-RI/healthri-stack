import { Service } from '@angular/core';
import type { ChatMessage, CreatedTicket, Draft, MessageSource, Question } from './chat.model';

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
   * The message sent whose answer has not come back. It is in the same record as the messages,
   * so one write both adds the answered message to the conversation and drops it from here: a
   * message is never in both, which is what keeps a resend from adding it twice.
   */
  outbox?: OutgoingMessage;
}

const KEY_PREFIX = 'pob.conversation.';
/** The message box's text, apart from the conversation: it changes on every key press. */
const COMPOSER_PREFIX = 'pob.composer.';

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
 * Keeps a conversation per product in `localStorage`. Drafts are browser-only by decision (see
 * `docs/po-box.md`): the server stores none, so clearing site data clears them. Storage can be
 * missing, full or blocked (a private window), so every access is guarded and PO Box works,
 * without remembering, when it fails.
 */
@Service()
export class ConversationStorage {
  load(productId: string): StoredConversation | null {
    try {
      const text = localStorage.getItem(KEY_PREFIX + productId);
      if (text === null) {
        return null;
      }
      const parsed: unknown = JSON.parse(text);
      return isStored(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  save(productId: string, conversation: StoredConversation): void {
    try {
      localStorage.setItem(KEY_PREFIX + productId, JSON.stringify(conversation));
    } catch {
      // Not remembering is acceptable; breaking the conversation over it is not.
    }
  }

  /** What was in the message box last time, or an empty string. */
  loadComposer(productId: string): string {
    try {
      return localStorage.getItem(COMPOSER_PREFIX + productId) ?? '';
    } catch {
      return '';
    }
  }

  /** Remembers the message box's text; an empty box is not kept. */
  saveComposer(productId: string, text: string): void {
    try {
      if (text === '') {
        localStorage.removeItem(COMPOSER_PREFIX + productId);
      } else {
        localStorage.setItem(COMPOSER_PREFIX + productId, text);
      }
    } catch {
      // Not remembering is acceptable; breaking the message box over it is not.
    }
  }

  /** Forgets the conversation and the message box's text. */
  clear(productId: string): void {
    try {
      localStorage.removeItem(KEY_PREFIX + productId);
      localStorage.removeItem(COMPOSER_PREFIX + productId);
    } catch {
      // Nothing was stored that could be cleared.
    }
  }
}
