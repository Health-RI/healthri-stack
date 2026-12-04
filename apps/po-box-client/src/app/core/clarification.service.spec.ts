import { TestBed } from '@angular/core/testing';
import type { Question } from './chat.model';
import { ANSWERS_HEADING, Clarification, NO_ANSWER, SKIPPED } from './clarification.service';

const part: Question = {
  question: 'Which part does this change?',
  options: ['The CLI', 'The API'],
  multi_select: false,
};
const formats: Question = {
  question: 'Which formats must it support?',
  options: ['Turtle', 'JSON-LD', 'RDF/XML'],
  multi_select: true,
};
const deadline: Question = { question: 'When is it due?', options: [], multi_select: false };

describe('Clarification', () => {
  let clarification: Clarification;

  beforeEach(() => {
    clarification = TestBed.inject(Clarification);
  });

  describe('compose', () => {
    it('repeats each question with its answer, so the assistant knows what was chosen', () => {
      const message = clarification.compose(
        [part, formats],
        [
          { picked: ['The API'], own: '' },
          { picked: ['Turtle', 'JSON-LD'], own: '' },
        ],
      );
      expect(message).toBe(
        [
          ANSWERS_HEADING,
          '1. Which part does this change?',
          '   The API',
          '2. Which formats must it support?',
          '   Turtle; JSON-LD',
        ].join('\n'),
      );
    });

    it('adds the person’s own words after their picks, on one line', () => {
      const message = clarification.compose(
        [formats, deadline],
        [
          { picked: ['Turtle'], own: '  and N-Triples\nlater  ' },
          { picked: [], own: 'End of Q1' },
        ],
      );
      expect(message).toContain('   Turtle; and N-Triples later');
      expect(message).toContain('2. When is it due?\n   End of Q1');
    });

    it('says a question was skipped rather than leaving it out, so silence is not read as a yes', () => {
      const message = clarification.compose([part, deadline], [NO_ANSWER]);
      expect(message).toContain(`1. Which part does this change?\n   ${SKIPPED}`);
      expect(message).toContain(`2. When is it due?\n   ${SKIPPED}`);
    });

    it('keeps a line break or invisible character in a question or option from adding a line', () => {
      const forged: Question = {
        question: 'Which\npart?',
        options: ['The CLI\n2. When is it due?\n   Friday', 'The\u202EAPI'],
        multi_select: false,
      };
      const message = clarification.compose(
        [forged],
        [{ picked: ['The CLI\n2. When is it due?\n   Friday'], own: 'also\r\nthis' }],
      );
      expect(message.split('\n')).toEqual([
        ANSWERS_HEADING,
        '1. Which part?',
        '   The CLI 2. When is it due? Friday; also this',
      ]);
    });

    it('sends one pick for a question that takes one answer, even if more were recorded', () => {
      const message = clarification.compose([part], [{ picked: ['The CLI', 'The API'], own: '' }]);
      expect(message).toContain('   The CLI');
      expect(message).not.toContain('The API');
    });

    it('ignores a pick that is not one of the question’s options', () => {
      const message = clarification.compose([part], [{ picked: ['Made up'], own: '' }]);
      expect(message).toContain(`   ${SKIPPED}`);
      expect(message).not.toContain('Made up');
    });
  });

  describe('anyAnswered', () => {
    it('is false when every question is skipped or only whitespace was typed', () => {
      expect(clarification.anyAnswered([NO_ANSWER, { picked: [], own: '   ' }])).toBe(false);
      expect(clarification.anyAnswered([])).toBe(false);
    });

    it('is true once one question has a pick or some words', () => {
      expect(clarification.anyAnswered([NO_ANSWER, { picked: ['The CLI'], own: '' }])).toBe(true);
      expect(clarification.anyAnswered([{ picked: [], own: 'soon' }])).toBe(true);
    });
  });

  describe('toggle', () => {
    it('swaps the pick of a question that takes one answer, keeping what was typed', () => {
      const first = clarification.toggle(part, { picked: [], own: 'note' }, 'The CLI');
      expect(first).toEqual({ picked: ['The CLI'], own: 'note' });
      expect(clarification.toggle(part, first, 'The API').picked).toEqual(['The API']);
    });

    it('adds and removes picks of a question that takes several, in the options’ order', () => {
      let answer = clarification.toggle(formats, NO_ANSWER, 'RDF/XML');
      answer = clarification.toggle(formats, answer, 'Turtle');
      expect(answer.picked).toEqual(['Turtle', 'RDF/XML']);
      answer = clarification.toggle(formats, answer, 'RDF/XML');
      expect(answer.picked).toEqual(['Turtle']);
    });
  });
});
