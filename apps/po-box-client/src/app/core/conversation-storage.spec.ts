import { TestBed } from '@angular/core/testing';
import { ConversationStorage } from './conversation-storage';

const KEY = 'pob.conversation.alpha';
const base = { messages: [], drafts: [], created: {} };

describe('ConversationStorage', () => {
  let storage: ConversationStorage;

  beforeEach(() => {
    localStorage.clear();
    storage = TestBed.inject(ConversationStorage);
  });

  const stored = (value: unknown) => {
    localStorage.setItem(KEY, JSON.stringify(value));
    return storage.load('alpha');
  };

  it('loads what it saved', () => {
    const conversation = {
      ...base,
      questions: [{ question: 'Which part?', options: ['a', 'b'], multi_select: false }],
    };
    storage.save('alpha', conversation);
    expect(storage.load('alpha')).toEqual(conversation);
  });

  it('loads a conversation stored before PO Box asked questions', () => {
    expect(stored(base)).toEqual(base);
  });

  it('ignores a record whose questions are not a list', () => {
    expect(stored({ ...base, questions: 'Which part?' })).toBeNull();
  });

  it('ignores a record with a malformed question, rather than breaking the chat on every reload', () => {
    expect(stored({ ...base, questions: [{ question: 'Which part?' }] })).toBeNull();
    expect(
      stored({ ...base, questions: [{ question: 1, options: [], multi_select: false }] }),
    ).toBeNull();
    expect(
      stored({ ...base, questions: [{ question: 'Q', options: [1], multi_select: false }] }),
    ).toBeNull();
    expect(stored({ ...base, questions: [null] })).toBeNull();
  });

  it('ignores text that is not JSON', () => {
    localStorage.setItem(KEY, '{not json');
    expect(storage.load('alpha')).toBeNull();
  });
});
