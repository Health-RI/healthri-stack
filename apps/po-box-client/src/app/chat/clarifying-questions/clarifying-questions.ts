import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { Button, Checkbox, TextField } from '@health-ri/ui';
import type { Question } from '../../core/chat.model';
import {
  type Answer,
  Clarification,
  MAX_OWN_ANSWER_CHARS,
  NO_ANSWER,
} from '../../core/clarification.service';

/**
 * The assistant's clarifying questions, each with answers to pick from and a box for the person's
 * own words. It only holds what is being picked and typed; turning the answers into a message is
 * `Clarification`'s, and sending it is the conversation's.
 */
@Component({
  selector: 'pob-clarifying-questions',
  imports: [Button, Checkbox, TextField],
  templateUrl: './clarifying-questions.html',
  styleUrl: './clarifying-questions.scss',
})
export class ClarifyingQuestions {
  private readonly clarification = inject(Clarification);

  readonly questions = input.required<readonly Question[]>();
  /** While nothing can be sent (a reply is on its way, a draft is being edited, ...). */
  readonly disabled = input(false);

  /** The answers, one per question in the same order, when the person sends them. */
  readonly answered = output<Answer[]>();

  /** One answer per question; starts empty again whenever the questions change. */
  protected readonly answers = linkedSignal<Answer[]>(() => this.questions().map(() => NO_ANSWER));

  protected readonly canSend = computed(
    () => !this.disabled() && this.clarification.anyAnswered(this.answers()),
  );

  protected readonly maxOwnChars = MAX_OWN_ANSWER_CHARS;

  private readonly idPrefix = `pob-question-${crypto.randomUUID()}`;

  /** The radios of one question share a name, so the browser lets only one be checked. */
  protected name(index: number): string {
    return `${this.idPrefix}-${index}`;
  }

  protected optionId(index: number, optionIndex: number): string {
    return `${this.idPrefix}-${index}-option-${optionIndex}`;
  }

  protected ownId(index: number): string {
    return `${this.idPrefix}-${index}-own`;
  }

  protected isPicked(index: number, option: string): boolean {
    return this.answers().at(index)?.picked.includes(option) ?? false;
  }

  protected pick(index: number, option: string): void {
    const question = this.questions().at(index);
    if (question === undefined) {
      return;
    }
    this.answers.update((answers) =>
      answers.map((answer, i) =>
        i === index ? this.clarification.toggle(question, answer, option) : answer,
      ),
    );
  }

  protected write(index: number, event: Event): void {
    const own = (event.target as HTMLInputElement).value;
    this.answers.update((answers) =>
      answers.map((answer, i) => (i === index ? { ...answer, own } : answer)),
    );
  }

  protected submit(): void {
    if (this.canSend()) {
      this.answered.emit(this.answers());
    }
  }
}
