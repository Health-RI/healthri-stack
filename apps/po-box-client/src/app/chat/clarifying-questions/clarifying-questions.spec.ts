import { TestBed } from '@angular/core/testing';
import type { Question } from '../../core/chat.model';
import type { Answer } from '../../core/clarification.service';
import { MAX_OWN_ANSWER_CHARS } from '../../core/clarification.service';
import { ClarifyingQuestions } from './clarifying-questions';

const QUESTIONS: Question[] = [
  {
    question: 'Which part does this change?',
    options: ['The CLI', 'The API'],
    multi_select: false,
  },
  { question: 'Which formats?', options: ['Turtle', 'JSON-LD'], multi_select: true },
  { question: 'When is it due?', options: [], multi_select: false },
];

function render(questions: Question[] = QUESTIONS, disabled = false) {
  const fixture = TestBed.createComponent(ClarifyingQuestions);
  fixture.componentRef.setInput('questions', questions);
  fixture.componentRef.setInput('disabled', disabled);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const sent: Answer[][] = [];
  fixture.componentInstance.answered.subscribe((answers) => sent.push(answers));
  const sendButton = () =>
    Array.from(root.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Send answers'),
    );
  const option = (label: string) =>
    Array.from(root.querySelectorAll('label'))
      .find((l) => l.textContent?.trim() === label)
      ?.querySelector('input') as HTMLInputElement;
  return { fixture, root, sent, sendButton, option };
}

describe('ClarifyingQuestions', () => {
  it('shows each question with its answers: radios for one answer, checkboxes for several', () => {
    const { root, option } = render();
    const legends = Array.from(root.querySelectorAll('legend')).map((l) => l.textContent?.trim());
    expect(legends).toEqual(QUESTIONS.map((q) => q.question));
    expect(option('The CLI').type).toBe('radio');
    expect(option('Turtle').type).toBe('checkbox');
    expect(root.textContent).toContain('Pick all that apply.');
  });

  it('gives every question a labelled box for the person’s own words', () => {
    const { root } = render();
    const boxes = Array.from(root.querySelectorAll('input[type=text]'));
    expect(boxes).toHaveLength(3);
    for (const box of boxes) {
      expect(root.querySelector(`label[for="${box.id}"]`)).not.toBeNull();
    }
    expect(root.querySelector(`label[for="${boxes[2].id}"]`)?.textContent?.trim()).toBe(
      'Your answer',
    );
  });

  it('caps each own-words answer, so the answers together always fit in one message', () => {
    const { root } = render();
    for (const box of Array.from(root.querySelectorAll<HTMLInputElement>('input[type=text]'))) {
      expect(box.maxLength).toBe(MAX_OWN_ANSWER_CHARS);
    }
  });

  it('cannot send before anything is answered', () => {
    const { sendButton } = render();
    expect(sendButton()?.disabled).toBe(true);
  });

  it('sends what was picked and typed, one answer per question, unanswered ones empty', () => {
    const { fixture, root, sent, sendButton, option } = render();
    option('The API').dispatchEvent(new Event('change'));
    option('Turtle').dispatchEvent(new Event('change'));
    option('JSON-LD').dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(sendButton()?.disabled).toBe(false);
    root.querySelector('form')?.dispatchEvent(new Event('submit'));

    expect(sent).toEqual([
      [
        { picked: ['The API'], own: '' },
        { picked: ['Turtle', 'JSON-LD'], own: '' },
        { picked: [], own: '' },
      ],
    ]);
  });

  it('counts words typed into a question with no options as an answer', () => {
    const { fixture, root, sent } = render();
    const box = root.querySelectorAll('input[type=text]')[2] as HTMLInputElement;
    box.value = 'End of Q1';
    box.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    root.querySelector('form')?.dispatchEvent(new Event('submit'));
    expect(sent[0][2]).toEqual({ picked: [], own: 'End of Q1' });
  });

  it('sends nothing while disabled, even with answers', () => {
    const { fixture, root, sent, sendButton, option } = render(QUESTIONS, true);
    option('The CLI').dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(sendButton()?.disabled).toBe(true);
    root.querySelector('form')?.dispatchEvent(new Event('submit'));
    expect(sent).toEqual([]);
  });

  it('starts empty again when the assistant asks new questions', () => {
    const { fixture, option, sendButton } = render();
    option('The CLI').dispatchEvent(new Event('change'));
    fixture.componentRef.setInput('questions', [
      { question: 'Who uses it?', options: ['Stewards', 'Researchers'], multi_select: false },
    ]);
    fixture.detectChanges();
    expect(sendButton()?.disabled).toBe(true);
    expect(option('Stewards').checked).toBe(false);
  });
});
