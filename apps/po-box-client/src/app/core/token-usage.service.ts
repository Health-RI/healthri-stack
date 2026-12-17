import { Service } from '@angular/core';
import type { TokenUsage } from './chat.model';

/**
 * The largest count of any one kind the server accepts when a ticket is created
 * (`MAX_REPORTED_TOKENS` in `po-box-server`'s `token_usage.rs`; it has to be kept in step by hand).
 * A count the server refuses would keep the ticket from being created, over a number that is only
 * logged, so a stored count beyond it is not sent.
 */
export const MAX_REPORTED_TOKENS = 1_000_000_000;

/** Token counts with every kind present; the API leaves out a kind that is zero. */
export type Tokens = Required<TokenUsage>;

/**
 * What a conversation has cost so far, per draft. It is an approximation for the ticket log (see
 * `docs/po-box.md`): a reply's tokens are shared evenly between the drafts that are still open,
 * because the conversation does not say which draft a question or an answer was about.
 */
export interface TokenTally {
  /** The share of each draft that is not yet a ticket, by draft id. */
  drafts: Record<string, Tokens>;
  /**
   * Tokens spent while there was no draft to give them to (the assistant's first questions). They
   * go to the drafts of the next reply, so a conversation that starts with questions is not
   * counted short.
   */
  unassigned: Tokens;
}

/** Adds up and shares out token counts. Holds no state: the conversation keeps the tally. */
@Service()
export class TokenUsageService {
  none(): Tokens {
    return {
      input_tokens: 0,
      output_tokens: 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    };
  }

  emptyTally(): TokenTally {
    return { drafts: {}, unassigned: this.none() };
  }

  plus(first: TokenUsage, second: TokenUsage): Tokens {
    return {
      input_tokens: (first.input_tokens ?? 0) + (second.input_tokens ?? 0),
      output_tokens: (first.output_tokens ?? 0) + (second.output_tokens ?? 0),
      cache_creation_input_tokens:
        (first.cache_creation_input_tokens ?? 0) + (second.cache_creation_input_tokens ?? 0),
      cache_read_input_tokens:
        (first.cache_read_input_tokens ?? 0) + (second.cache_read_input_tokens ?? 0),
    };
  }

  /**
   * Books what a reply cost: shared evenly between `draftIds`, with what earlier replies had no
   * draft for. When there are none yet it waits in `unassigned`. Nothing is lost to rounding: the
   * first drafts take the odd tokens, so the shares add up to what was spent.
   */
  spend(tally: TokenTally, draftIds: readonly string[], usage: TokenUsage): TokenTally {
    const pool = this.plus(tally.unassigned, usage);
    if (draftIds.length === 0) {
      return { drafts: tally.drafts, unassigned: pool };
    }
    // A `Map`, not an object indexed by id: a draft id is data, and `__proto__` must stay a key.
    const drafts = new Map(Object.entries(tally.drafts));
    draftIds.forEach((id, index) => {
      drafts.set(
        id,
        this.plus(drafts.get(id) ?? this.none(), this.shareOf(pool, draftIds.length, index)),
      );
    });
    return { drafts: Object.fromEntries(drafts), unassigned: this.none() };
  }

  /** Books what a call about one draft cost (the epic suggestion) to that draft alone. */
  spendOn(tally: TokenTally, draftId: string, usage: TokenUsage): TokenTally {
    const drafts = new Map(Object.entries(tally.drafts));
    drafts.set(draftId, this.plus(drafts.get(draftId) ?? this.none(), usage));
    return { drafts: Object.fromEntries(drafts), unassigned: tally.unassigned };
  }

  /** The tally without a draft that is gone: its tokens went with it. */
  forget(tally: TokenTally, draftId: string): TokenTally {
    return {
      drafts: Object.fromEntries(Object.entries(tally.drafts).filter(([id]) => id !== draftId)),
      unassigned: tally.unassigned,
    };
  }

  /**
   * What the draft has cost, or `null` when nothing was booked to it, or when a count is beyond
   * what the server accepts (which would stop the ticket from being created over a number that is
   * only logged; the cost is then simply not sent).
   */
  of(tally: TokenTally, draftId: string): Tokens | null {
    const tokens = new Map(Object.entries(tally.drafts)).get(draftId) ?? null;
    return tokens !== null && Object.values(tokens).every((count) => count <= MAX_REPORTED_TOKENS)
      ? tokens
      : null;
  }

  /** The `index`th of `parts` equal shares of `total`, the first shares taking the remainder. */
  private shareOf(total: Tokens, parts: number, index: number): Tokens {
    const share = (count: number): number =>
      Math.floor(count / parts) + (index < count % parts ? 1 : 0);
    return {
      input_tokens: share(total.input_tokens),
      output_tokens: share(total.output_tokens),
      cache_creation_input_tokens: share(total.cache_creation_input_tokens),
      cache_read_input_tokens: share(total.cache_read_input_tokens),
    };
  }
}
