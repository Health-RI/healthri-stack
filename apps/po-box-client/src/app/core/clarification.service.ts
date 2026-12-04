import { Service } from '@angular/core';
import type { Question } from './chat.model';

/** What the person answered to one question: the suggested answers they picked, and their own words. */
export interface Answer {
  picked: readonly string[];
  own: string;
}

/** An answer with nothing picked and nothing written: the question is skipped. */
export const NO_ANSWER: Answer = { picked: [], own: '' };

/** Opens the message that carries the answers, so the assistant reads it as answers. */
export const ANSWERS_HEADING = 'My answers to your questions:';

/** What stands in for a question the person did not answer; the prompt tells the model what it means. */
export const SKIPPED = '(skipped)';

/**
 * The longest answer the person may write to one question. Four questions of up to 300 characters
 * with four options of up to 150 each (the server's caps) plus four answers this long stay well
 * under the 8000 characters a message may have (`MAX_MESSAGE_CHARS`), so the answers can never be
 * rejected as too long without the person being able to tell which one to shorten.
 */
export const MAX_OWN_ANSWER_CHARS = 1000;

/**
 * `text` as one line: control characters (newlines included) and invisible format characters
 * (zero-width spaces, bidirectional overrides) become spaces, and each run of whitespace one space.
 * The server already cleans the questions this way; doing it here too means the message never
 * depends on that, and a question or option can never add a line the person did not see.
 */
function oneLine(text: string): string {
  return text
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Turning the assistant's clarifying questions and the person's answers into the next message.
 *
 * The answers go back as an ordinary message, not as a separate field: the server keeps nothing
 * between turns and the model only sees the conversation, so a message that repeats each question
 * with its answer is what lets the model (and the person reading the chat back) know what was
 * asked and what was chosen. A question left unanswered is said to be skipped, so the model does
 * not take silence as agreement with one of its suggestions.
 */
@Service()
export class Clarification {
  /** Whether the person gave this answer anything: a pick or some words of their own. */
  isAnswered(answer: Answer): boolean {
    return answer.picked.length > 0 || answer.own.trim() !== '';
  }

  /** Whether at least one question has an answer; sending only skips says nothing. */
  anyAnswered(answers: readonly Answer[]): boolean {
    return answers.some((answer) => this.isAnswered(answer));
  }

  /**
   * The message that answers `questions`, one numbered entry per question with its answer
   * indented under it. `answers` is matched to `questions` by position; a missing one is skipped.
   * Only the options the question offered count as picked, so a stale pick cannot slip through,
   * and a question that takes one answer sends at most one, whatever `answer.picked` holds. Every
   * piece is put on one line (see `oneLine`), so each question is exactly two lines of the message.
   */
  compose(questions: readonly Question[], answers: readonly Answer[]): string {
    const entries = questions.map((question, index) => {
      const answer = answers.at(index) ?? NO_ANSWER;
      const offered = question.options.filter((option) => answer.picked.includes(option));
      const picked = question.multi_select ? offered : offered.slice(0, 1);
      const own = oneLine(answer.own);
      const parts = (own === '' ? picked : [...picked, own]).map(oneLine);
      const text = parts.length === 0 ? SKIPPED : parts.join('; ');
      return `${index + 1}. ${oneLine(question.question)}\n   ${text}`;
    });
    return [ANSWERS_HEADING, ...entries].join('\n');
  }

  /**
   * The answer after the person picks or unpicks `option`. A question that takes one answer
   * swaps the pick; one that takes several adds or removes it, keeping the options' order.
   */
  toggle(question: Question, answer: Answer, option: string): Answer {
    if (!question.multi_select) {
      return { ...answer, picked: [option] };
    }
    const picked = answer.picked.includes(option)
      ? answer.picked.filter((chosen) => chosen !== option)
      : question.options.filter(
          (candidate) => candidate === option || answer.picked.includes(candidate),
        );
    return { ...answer, picked };
  }
}
