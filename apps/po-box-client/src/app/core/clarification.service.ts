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
   * Only the options the question offered count as picked, so a stale pick cannot slip through.
   */
  compose(questions: readonly Question[], answers: readonly Answer[]): string {
    const entries = questions.map((question, index) => {
      const answer = answers.at(index) ?? NO_ANSWER;
      const picked = question.options.filter((option) => answer.picked.includes(option));
      const own = answer.own.trim().replace(/\s*\r?\n\s*/g, ' ');
      const parts = own === '' ? picked : [...picked, own];
      const text = parts.length === 0 ? SKIPPED : parts.join('; ');
      return `${index + 1}. ${question.question}\n   ${text}`;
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
