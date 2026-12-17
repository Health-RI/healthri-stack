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

  describe('the token tally', () => {
    const tokens = {
      input_tokens: 5,
      output_tokens: 6,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 7,
    };
    const usage = { drafts: { 'draft-1': tokens }, unassigned: tokens };

    it('loads what it saved', () => {
      storage.save('alpha', { ...base, usage });
      expect(storage.load('alpha')).toEqual({ ...base, usage });
    });

    it('loads a conversation stored before tokens were counted', () => {
      expect(stored(base)?.usage).toBeUndefined();
    });

    it.each([
      ['a tally that is not an object', 'many'],
      ['a tally without its unassigned tokens', { drafts: {} }],
      [
        'a draft whose count is missing a kind',
        { drafts: { a: { input_tokens: 1 } }, unassigned: tokens },
      ],
      [
        'a count that is negative',
        { drafts: { a: { ...tokens, input_tokens: -1 } }, unassigned: tokens },
      ],
      [
        'a count that is not a whole number',
        { drafts: { a: { ...tokens, input_tokens: 1.5 } }, unassigned: tokens },
      ],
      [
        'a count beyond what the server accepts',
        { drafts: { a: { ...tokens, input_tokens: 1_000_000_001 } }, unassigned: tokens },
      ],
      [
        'a count that is not a number',
        { drafts: { a: { ...tokens, output_tokens: '5' } }, unassigned: tokens },
      ],
    ])(
      'drops %s, keeping the conversation, rather than sending nonsense to the server',
      (_name, bad) => {
        // The count is only an approximation sent along with a ticket; the messages and drafts
        // beside it are what the person wrote, and are not lost over it.
        expect(stored({ ...base, usage: bad })).toEqual(base);
      },
    );
  });

  it('ignores text that is not JSON', () => {
    localStorage.setItem(KEY, '{not json');
    expect(storage.load('alpha')).toBeNull();
  });

  describe('the message on its way', () => {
    const outbox = { id: 'm-1', text: 'Plan it', source: 'box' as const };

    it('loads an outbox it saved', () => {
      storage.save('alpha', { ...base, outbox });
      expect(storage.load('alpha')?.outbox).toEqual(outbox);
    });

    it('ignores a record whose outbox is malformed, rather than resending something odd', () => {
      expect(stored({ ...base, outbox: 'Plan it' })).toBeNull();
      expect(stored({ ...base, outbox: { ...outbox, id: 1 } })).toBeNull();
      expect(stored({ ...base, outbox: { ...outbox, text: null } })).toBeNull();
      expect(stored({ ...base, outbox: { ...outbox, source: 'elsewhere' } })).toBeNull();
    });
  });

  describe('the message box', () => {
    it('remembers its text per product', () => {
      storage.saveComposer('alpha', 'half a thought');
      expect(storage.loadComposer('alpha')).toBe('half a thought');
      expect(storage.loadComposer('beta')).toBe('');
    });

    it('does not keep an empty box', () => {
      storage.saveComposer('alpha', 'text');
      storage.saveComposer('alpha', '');
      expect(localStorage.getItem('pob.composer.alpha')).toBeNull();
    });

    it('is forgotten with the conversation', () => {
      storage.saveComposer('alpha', 'text');
      storage.clear('alpha');
      expect(storage.loadComposer('alpha')).toBe('');
    });

    it('is empty, not a crash, when storage is blocked', () => {
      jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('blocked');
      });
      expect(storage.loadComposer('alpha')).toBe('');
      jest.restoreAllMocks();
    });
  });
});
