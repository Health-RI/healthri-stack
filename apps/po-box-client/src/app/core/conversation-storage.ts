import { Service } from '@angular/core';
import type { ChatMessage, CreatedTicket, Draft, Question } from './chat.model';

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
}

const KEY_PREFIX = 'pob.conversation.';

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

  clear(productId: string): void {
    try {
      localStorage.removeItem(KEY_PREFIX + productId);
    } catch {
      // Nothing was stored that could be cleared.
    }
  }
}
