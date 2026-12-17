import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import type { ChatRequest, ChatResponse, Draft } from './chat.model';
import { ChatService } from './chat.service';
import { ContextService } from './context.service';
import { ConversationStorage } from './conversation-storage';
import { ConversationService, MAX_MESSAGES, SESSION_ENDED_MESSAGE } from './conversation.service';
import type { Tokens } from './token-usage.service';

const draft = (id: string, title: string): Draft => ({
  id,
  ticket_type: 'task',
  title,
  fields: [],
});

describe('ConversationService', () => {
  let sent: ChatRequest[];
  let answer: () => ReturnType<ChatService['send']>;
  let service: ConversationService;
  let storage: ConversationStorage;
  let building: ReturnType<typeof signal<boolean>>;
  let ensureReady: jest.Mock<Promise<void>, [string]>;
  let stop: jest.Mock<void, []>;

  beforeEach(() => {
    building = signal(false);
    ensureReady = jest.fn(() => Promise.resolve());
    stop = jest.fn();
    sent = [];
    answer = () =>
      of({ reply: 'Drafted.', drafts: [draft('draft-1', 'Move it')], questions: [], usage: {} });
    TestBed.configureTestingModule({
      providers: [
        { provide: ContextService, useValue: { building, ensureReady, stop } },
        {
          provide: ChatService,
          useValue: {
            send: (request: ChatRequest) => {
              // jsdom has no structuredClone; a JSON copy keeps what was sent at that moment.
              sent.push(JSON.parse(JSON.stringify(request)) as ChatRequest);
              return answer();
            },
          },
        },
      ],
    });
    localStorage.clear();
    service = TestBed.inject(ConversationService);
    storage = TestBed.inject(ConversationStorage);
    service.open('alpha');
  });

  it('sends the whole conversation and the current drafts, then shows the reply and new drafts', async () => {
    expect(await service.send('  I need a task  ')).toBe(true);

    expect(sent[0]).toEqual({
      product_id: 'alpha',
      messages: [{ role: 'user', content: 'I need a task' }],
      drafts: [],
      acknowledge_personal_data: false,
    });
    expect(service.messages()).toEqual([
      { role: 'user', content: 'I need a task' },
      { role: 'assistant', content: 'Drafted.' },
    ]);
    expect(service.drafts().map((d) => d.title)).toEqual(['Move it']);

    answer = () =>
      of({
        reply: 'Changed.',
        drafts: [draft('draft-1', 'Move it, faster')],
        questions: [],
        usage: {},
      });
    await service.send('make it faster');
    expect(sent[1].messages).toHaveLength(3);
    expect(sent[1].drafts.map((d) => d.title)).toEqual(['Move it']);
    expect(service.drafts()[0].title).toBe('Move it, faster');
  });

  it('adds nothing and explains when the server refuses, so the same words can be tried again', async () => {
    answer = () =>
      throwError(
        () =>
          new HttpErrorResponse({ status: 502, error: { error: 'The assistant is unavailable' } }),
      );

    expect(await service.send('hello')).toBe(false);

    expect(service.messages()).toEqual([]);
    expect(service.error()).toBe('The assistant is unavailable');
    expect(service.sending()).toBe(false);

    answer = () => of({ reply: 'ok', drafts: [], questions: [], usage: {} });
    expect(await service.send('hello')).toBe(true);
    expect(service.error()).toBeNull();
  });

  it('ignores blank messages and a second message while one is on its way', async () => {
    expect(await service.send('   ')).toBe(false);
    expect(sent).toHaveLength(0);

    const reply = new Subject<ChatResponse>();
    answer = () => reply;
    const first = service.send('one');
    expect(await service.send('two')).toBe(false);
    reply.next({ reply: 'r', drafts: [], questions: [], usage: {} });
    await first;
    expect(sent).toHaveLength(1);
  });

  it('stops before the conversation goes past what the server accepts', async () => {
    for (let n = 0; n < MAX_MESSAGES / 2; n++) {
      answer = () => of({ reply: 'r', drafts: [], questions: [], usage: {} });
      await service.send(`message ${String(n)}`);
    }
    expect(service.full()).toBe(true);
    expect(await service.send('one more')).toBe(false);
    expect(sent).toHaveLength(MAX_MESSAGES / 2);
  });

  it('remembers the conversation per product across a reload, and nowhere else', async () => {
    await service.send('I need a task');
    service.markCreated('draft-1', { key: 'IMPL-100', url: 'http://jira/browse/IMPL-100' });

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    const reloaded = TestBed.inject(ConversationService);
    reloaded.open('alpha');
    expect(reloaded.messages()).toHaveLength(2);
    expect(reloaded.drafts()).toHaveLength(1);
    expect(reloaded.created()['draft-1'].key).toBe('IMPL-100');

    reloaded.open('beta');
    expect(reloaded.messages()).toEqual([]);
  });

  it('forgets everything on reset, including what the browser kept', async () => {
    await service.send('I need a task');
    service.reset();

    expect(service.messages()).toEqual([]);
    expect(service.drafts()).toEqual([]);
    expect(storage.load('alpha')).toBeNull();
  });

  describe('what the latest reply brought', () => {
    const highlights = () => [...service.draftHighlights()];

    it('names the new messages, and the drafts the reply added or changed', async () => {
      await service.send('First');
      expect(service.lastReply()).toEqual({ seq: 1, firstNewMessage: 0 });
      expect(highlights()).toEqual([['draft-1', { kind: 'new', seq: 1 }]]);

      answer = () =>
        of({
          reply: 'Renamed it.',
          drafts: [draft('draft-1', 'Move it now'), draft('draft-2', 'Fix it')],
          questions: [],
          usage: {},
        });
      await service.send('Second');
      expect(service.lastReply()).toEqual({ seq: 2, firstNewMessage: 2 });
      expect(highlights()).toEqual([
        ['draft-1', { kind: 'updated', seq: 2 }],
        ['draft-2', { kind: 'new', seq: 2 }],
      ]);
      expect(service.changedDrafts()).toEqual([
        { draft: draft('draft-1', 'Move it now'), kind: 'updated' },
        { draft: draft('draft-2', 'Fix it'), kind: 'new' },
      ]);
    });

    it('keeps the previous reply when sending fails', async () => {
      await service.send('First');
      const before = service.lastReply();
      answer = () => throwError(() => new HttpErrorResponse({ status: 502 }));
      await service.send('Second');
      expect(service.lastReply()).toBe(before);
      expect(highlights()).toEqual([['draft-1', { kind: 'new', seq: 1 }]]);
    });

    it('stops marking only the draft the person edits or discards', async () => {
      answer = () =>
        of({
          reply: 'Three.',
          drafts: [
            draft('draft-1', 'Move it'),
            draft('draft-2', 'Fix it'),
            draft('draft-3', 'Test it'),
          ],
          questions: [],
          usage: {},
        });
      await service.send('Three things');
      const arrival = service.lastReply();

      service.updateDraft(draft('draft-1', 'Move it by hand'));
      service.removeDraft('draft-2');

      expect(highlights()).toEqual([['draft-3', { kind: 'new', seq: 1 }]]);
      // Editing is not a new arrival: the record of the reply itself is untouched.
      expect(service.lastReply()).toBe(arrival);
    });

    it('is forgotten on reset and when a product opens, and is not remembered', async () => {
      await service.send('First');
      service.open('beta');
      expect(service.lastReply()).toBeNull();
      expect(highlights()).toEqual([]);

      service.open('alpha');
      expect(service.lastReply()).toBeNull();
      await service.send('Again');
      service.reset();
      expect(service.lastReply()).toBeNull();
      expect(highlights()).toEqual([]);
    });

    it('keeps counting replies across a reset and another product, so each is a new arrival', async () => {
      await service.send('First');
      service.reset();
      await service.send('After starting over');
      expect(service.lastReply()?.seq).toBe(2);
      service.open('beta');
      await service.send('In another product');
      expect(service.lastReply()?.seq).toBe(3);
    });
  });

  describe('a reply that comes back after the conversation changed', () => {
    let replies: Subject<ChatResponse>;

    beforeEach(() => {
      replies = new Subject<ChatResponse>();
      answer = () => replies;
    });

    const reply: ChatResponse = {
      reply: 'Late.',
      drafts: [draft('draft-9', 'From before')],
      questions: [],
      usage: {},
    };

    it('is dropped after starting over, and the new conversation can send at once', async () => {
      const late = service.send('Before starting over');
      service.reset();
      expect(service.sending()).toBe(false);

      replies.next(reply);
      replies.complete();
      expect(await late).toBe(false);
      expect(service.messages()).toEqual([]);
      expect(service.drafts()).toEqual([]);
      expect(service.lastReply()).toBeNull();
      expect(storage.load('alpha')?.messages ?? []).toEqual([]);
    });

    it('is dropped after going to another product, which it does not touch', async () => {
      const late = service.send('In alpha');
      service.open('beta');

      replies.next(reply);
      replies.complete();
      expect(await late).toBe(false);
      expect(service.messages()).toEqual([]);
      expect(service.drafts()).toEqual([]);
      expect(storage.load('beta')).toBeNull();
    });

    it('does not report its failure in the new conversation', async () => {
      const late = service.send('Before starting over');
      service.reset();
      replies.error(new HttpErrorResponse({ status: 502 }));
      expect(await late).toBe(false);
      expect(service.error()).toBeNull();
    });

    it('does not end a send the new conversation has started meanwhile', async () => {
      const late = service.send('Before starting over');
      service.reset();
      const current = new Subject<ChatResponse>();
      answer = () => current;
      const next = service.send('After starting over');
      expect(service.sending()).toBe(true);

      replies.next(reply);
      replies.complete();
      await late;
      expect(service.sending()).toBe(true);

      current.next({ reply: 'Now.', drafts: [], questions: [], usage: {} });
      current.complete();
      expect(await next).toBe(true);
      expect(service.sending()).toBe(false);
    });
  });

  describe('whether a message would go out', () => {
    it('says no for an empty message, or while another is on its way', () => {
      expect(service.canSend('   ')).toBe(false);
      expect(service.canSend('A task')).toBe(true);
      answer = () => new Subject<ChatResponse>();
      void service.send('A task');
      expect(service.canSend('Another')).toBe(false);
    });

    it('says no while a draft is open for editing, and while the product text is built', () => {
      service.setEditing('draft-1', true);
      expect(service.canSend('A task')).toBe(false);
      service.setEditing('draft-1', false);
      building.set(true);
      expect(service.canSend('A task')).toBe(false);
    });

    it('says no for answers when there are no questions, or none is answered', async () => {
      expect(service.canAnswer([{ picked: ['Production'], own: '' }])).toBe(false);
      answer = () =>
        of({
          reply: 'Which?',
          drafts: [],
          questions: [{ question: 'Where?', options: ['Production', 'Test'], multi_select: false }],
        });
      await service.send('A bug');
      expect(service.canAnswer([{ picked: [], own: '' }])).toBe(false);
      expect(service.canAnswer([{ picked: ['Production'], own: '' }])).toBe(true);
    });

    it('says no for a held message when nothing is held', () => {
      expect(service.canSendHeld()).toBe(false);
    });
  });

  it('removes a draft and the record that it was created', async () => {
    await service.send('I need a task');
    service.markCreated('draft-1', { key: 'IMPL-100', url: 'u' });
    service.removeDraft('draft-1');

    expect(service.drafts()).toEqual([]);
    expect(service.created()).toEqual({});
    expect(storage.load('alpha')?.drafts).toEqual([]);
  });

  describe('undoing a discard', () => {
    const twoDrafts = (): ReturnType<ChatService['send']> =>
      of({
        reply: 'Drafted.',
        drafts: [draft('draft-1', 'Move it'), draft('draft-2', 'Test it')],
        questions: [],
        usage: {},
      });

    it('puts the discarded draft back where it was, here and in the browser', async () => {
      answer = twoDrafts;
      await service.send('Two things');
      service.removeDraft('draft-1');
      expect(service.discarded()?.draft.title).toBe('Move it');

      service.undoDiscard();

      expect(service.drafts().map((d) => d.id)).toEqual(['draft-1', 'draft-2']);
      expect(storage.load('alpha')?.drafts.map((d) => d.id)).toEqual(['draft-1', 'draft-2']);
      expect(service.discarded()).toBeNull();
    });

    it('puts back the record that the draft became a Jira ticket', async () => {
      await service.send('I need a task');
      service.markCreated('draft-1', { key: 'IMPL-100', url: 'u' });
      service.removeDraft('draft-1');

      service.undoDiscard();

      expect(service.created()).toEqual({ 'draft-1': { key: 'IMPL-100', url: 'u' } });
    });

    it('can no longer be undone once the next message is sent', async () => {
      answer = twoDrafts;
      await service.send('Two things');
      service.removeDraft('draft-1');
      await service.send('Go on');

      expect(service.discarded()).toBeNull();
      service.undoDiscard();
      expect(service.drafts().map((d) => d.id)).toEqual(['draft-1', 'draft-2']);
      expect(sent[1].drafts.map((d) => d.id)).toEqual(['draft-2']);
    });

    it('ignores a draft id it does not hold, and has nothing to undo', () => {
      service.removeDraft('nope');
      expect(service.discarded()).toBeNull();
    });
  });

  it('works without remembering when browser storage is unavailable', async () => {
    const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(await service.send('I need a task')).toBe(true);
    expect(service.drafts()).toHaveLength(1);
    setItem.mockRestore();
  });

  describe('when the server holds a message back for possible personal data', () => {
    const conflict = () =>
      throwError(
        () =>
          new HttpErrorResponse({
            status: 409,
            error: {
              error: 'looks like personal data',
              kinds: ['email', 'phone'],
              in_message: true,
              draft_ids: [],
            },
          }),
      );

    it('keeps the words, says what was flagged, and adds nothing to the conversation', async () => {
      answer = conflict;

      expect(await service.send('mail jan@example.org')).toBe(false);

      expect(service.held()).toEqual({
        text: 'mail jan@example.org',
        kinds: ['email', 'phone'],
        inMessage: true,
        draftIds: [],
        source: 'box',
      });
      // Not an error to show as one: the panel asks the person to confirm instead.
      expect(service.error()).toBeNull();
      expect(service.messages()).toEqual([]);
      expect(sent[0].acknowledge_personal_data).toBe(false);
    });

    it('sends the held message once the person confirms, saying they were told', async () => {
      answer = conflict;
      await service.send('mail jan@example.org');
      answer = () => of({ reply: 'ok', drafts: [], questions: [], usage: {} });

      expect(await service.sendHeld()).toBe(true);

      expect(sent[1].acknowledge_personal_data).toBe(true);
      expect(sent[1].messages[0].content).toBe('mail jan@example.org');
      expect(service.held()).toBeNull();
      expect(service.messages()).toHaveLength(2);
    });

    it('drops the held message when the person chooses to edit it', async () => {
      answer = conflict;
      await service.send('mail jan@example.org');
      service.dismissHeld();

      expect(service.held()).toBeNull();
      expect(await service.sendHeld()).toBe(false);
    });

    it('does not mistake any other conflict for personal data', async () => {
      answer = () =>
        throwError(
          () => new HttpErrorResponse({ status: 409, error: { error: 'something else' } }),
        );

      await service.send('hello');

      expect(service.held()).toBeNull();
      expect(service.error()).toBe('something else');
    });

    it('says when it was a draft, not the message, that held the personal data', async () => {
      answer = () =>
        throwError(
          () =>
            new HttpErrorResponse({
              status: 409,
              error: { error: 'x', kinds: ['email'], in_message: false, draft_ids: ['draft-1'] },
            }),
        );

      await service.send('go on');

      expect(service.held()).toEqual({
        text: 'go on',
        kinds: ['email'],
        inMessage: false,
        draftIds: ['draft-1'],
        source: 'box',
      });
    });

    describe('opening the flagged drafts for editing', () => {
      const holdFor = (draftIds: string[]) => {
        answer = () =>
          throwError(
            () =>
              new HttpErrorResponse({
                status: 409,
                error: { error: 'x', kinds: ['email'], in_message: false, draft_ids: draftIds },
              }),
          );
      };

      beforeEach(async () => {
        // One draft, "draft-1", exists after the first answer.
        await service.send('I need a task');
        service.drafts.update((drafts) => [...drafts, draft('draft-2', 'Other')]);
      });

      it('opens exactly the drafts that hold the data and drops the warning', async () => {
        holdFor(['draft-2']);
        await service.send('go on');

        service.editHeldDrafts();

        expect(service.held()).toBeNull();
        expect([...service.editing()]).toEqual(['draft-2']);
        // Nothing is sent while the draft is open, so the edit cannot be skipped by accident.
        expect(service.isEditing()).toBe(true);
      });

      it('keeps a draft the person already had open when it opens the flagged one', async () => {
        holdFor(['draft-2']);
        await service.send('go on');
        service.setEditing('draft-1', true);

        service.editHeldDrafts();

        expect([...service.editing()].sort()).toEqual(['draft-1', 'draft-2']);
      });

      it('skips a draft that already became a Jira ticket or is no longer there', async () => {
        service.markCreated('draft-1', { key: 'IMPL-1', url: 'https://jira.example/IMPL-1' });
        holdFor(['draft-1', 'draft-9', 'draft-2']);
        await service.send('go on');

        service.editHeldDrafts();

        expect([...service.editing()]).toEqual(['draft-2']);
      });

      it('only drops the warning when no flagged draft can be opened, and does nothing without one', async () => {
        service.editHeldDrafts();
        expect(service.editing().size).toBe(0);

        holdFor(['draft-9']);
        await service.send('go on');
        service.editHeldDrafts();

        expect(service.held()).toBeNull();
        expect(service.editing().size).toBe(0);
      });
    });
  });

  describe('editing a draft by hand', () => {
    beforeEach(async () => {
      await service.send('I need a task');
    });

    it('replaces only that draft and remembers the edit across a reload', () => {
      answer = () => of({ reply: 'unused', drafts: [], questions: [], usage: {} });
      service.drafts.update((drafts) => [...drafts, draft('draft-2', 'Other')]);

      service.updateDraft(draft('draft-1', 'Move it to the new host'));

      expect(service.drafts().map((d) => d.title)).toEqual(['Move it to the new host', 'Other']);
      expect(storage.load('alpha')?.drafts[0].title).toBe('Move it to the new host');
    });

    it('flags and unflags a draft as to be refined, and remembers it across a reload', () => {
      service.drafts.update((drafts) => [...drafts, draft('draft-2', 'Other')]);

      service.setToBeRefined('draft-1', true);

      expect(service.drafts().map((d) => d.to_be_refined === true)).toEqual([true, false]);
      expect(storage.load('alpha')?.drafts[0].to_be_refined).toBe(true);

      service.setToBeRefined('draft-1', false);

      expect(service.drafts()[0].to_be_refined).toBe(false);
    });

    describe('story points', () => {
      beforeEach(() => {
        service.drafts.update((drafts) => [
          { ...drafts[0], ticket_type: 'story', story_points: { value: 3, reason: 'A day.' } },
          draft('draft-2', 'A task'),
        ]);
      });

      it('sets the value the person picked, drops the assistant’s reason, and remembers it', () => {
        service.setStoryPoints('draft-1', 7);

        expect(service.drafts()[0].story_points).toEqual({ value: 7 });
        expect(storage.load('alpha')?.drafts[0].story_points).toEqual({ value: 7 });
      });

      it('gives a task no points, and leaves the other drafts as they were', () => {
        service.setStoryPoints('draft-2', 7);

        expect(service.drafts()[1].story_points).toBeUndefined();
        expect(service.drafts()[0].story_points).toEqual({ value: 3, reason: 'A day.' });
      });

      it('does not close an open editor, and goes to the assistant with the next message', async () => {
        service.setEditing('draft-1', true);

        service.setStoryPoints('draft-1', 7);
        expect(service.editing().has('draft-1')).toBe(true);

        service.setEditing('draft-1', false);
        answer = () => of({ reply: 'Noted.', drafts: [], questions: [], usage: {} });
        await service.send('and add a note');
        expect(sent[1].drafts[0].story_points).toEqual({ value: 7 });
      });
    });

    it('does not close an open editor when the flag is set', () => {
      service.setEditing('draft-1', true);

      service.setToBeRefined('draft-1', true);

      expect(service.editing().has('draft-1')).toBe(true);
    });

    it('sends the flag with the next message, so the assistant does not lose it', async () => {
      service.setToBeRefined('draft-1', true);
      answer = () => of({ reply: 'Noted.', drafts: [], questions: [], usage: {} });

      await service.send('and add a note');

      expect(sent[1].drafts[0].to_be_refined).toBe(true);
    });

    it('sends the edited draft with the next message, so the assistant continues from it', async () => {
      service.updateDraft(draft('draft-1', 'Move it to the new host'));
      answer = () => of({ reply: 'Noted.', drafts: [], questions: [], usage: {} });

      await service.send('and add a note');

      expect(sent[1].drafts.map((d) => d.title)).toEqual(['Move it to the new host']);
    });

    it('sends nothing while a draft is open for editing, then again once it is saved', async () => {
      service.setEditing('draft-1', true);

      expect(service.isEditing()).toBe(true);
      expect(await service.send('and add a note')).toBe(false);
      expect(sent).toHaveLength(1);
      expect(service.messages()).toHaveLength(2);

      service.updateDraft(draft('draft-1', 'Edited'));

      expect(service.isEditing()).toBe(false);
      expect(await service.send('and add a note')).toBe(true);
    });

    it('sends again when the edit is cancelled, with the draft as it was', async () => {
      service.setEditing('draft-1', true);
      service.setEditing('draft-1', false);

      expect(await service.send('and add a note')).toBe(true);
      expect(sent[1].drafts.map((d) => d.title)).toEqual(['Move it']);
    });

    it('stays blocked until every open edit is closed', () => {
      service.setEditing('draft-1', true);
      service.setEditing('draft-2', true);
      service.setEditing('draft-1', false);

      expect(service.isEditing()).toBe(true);
    });

    it('stops blocking when the draft being edited is discarded, or the conversation cleared', () => {
      service.setEditing('draft-1', true);
      service.removeDraft('draft-1');
      expect(service.isEditing()).toBe(false);

      service.setEditing('draft-9', true);
      service.reset();
      expect(service.isEditing()).toBe(false);
    });
  });
  describe('the product text the server builds from its repository', () => {
    it('is asked for when a chat is opened, so the server can check the repository', () => {
      expect(ensureReady).toHaveBeenCalledWith('alpha');
    });

    it('holds a first message back while the server is building the text, and sends nothing', async () => {
      building.set(true);

      expect(service.contextBuilding()).toBe(true);
      expect(await service.send('I need a task')).toBe(false);
      expect(sent).toEqual([]);
      expect(service.messages()).toEqual([]);

      building.set(false);
      expect(await service.send('I need a task')).toBe(true);
      expect(sent).toHaveLength(1);
    });

    it('stops being waited for when the person leaves the product', () => {
      service.close();

      expect(stop).toHaveBeenCalledTimes(1);
    });

    it('is asked for again when the person starts over, which is a new chat', async () => {
      await service.send('I need a task');
      ensureReady.mockClear();

      service.reset();

      expect(ensureReady).toHaveBeenCalledWith('alpha');
    });
  });

  describe('the assistant’s clarifying questions', () => {
    const asked = [
      { question: 'Which part?', options: ['The CLI', 'The API'], multi_select: false },
      { question: 'When is it due?', options: [], multi_select: false },
    ];

    beforeEach(async () => {
      answer = () => of({ reply: 'A few questions first.', drafts: [], questions: asked });
      await service.send('Make metadata easier');
    });

    it('keeps the questions of the latest reply, and remembers them across a reload', () => {
      expect(service.questions()).toEqual(asked);
      service.open('alpha');
      expect(service.questions()).toEqual(asked);
    });

    it('sends the answers as one message that repeats each question', async () => {
      answer = () =>
        of({ reply: 'Drafted.', drafts: [draft('draft-1', 'CLI')], questions: [], usage: {} });
      expect(
        await service.answer([
          { picked: ['The CLI'], own: '' },
          { picked: [], own: '' },
        ]),
      ).toBe(true);

      const last = sent[1].messages.at(-1);
      expect(last?.role).toBe('user');
      expect(last?.content).toContain('1. Which part?\n   The CLI');
      expect(last?.content).toContain('2. When is it due?\n   (skipped)');
      // The next reply's questions (none) replace the answered ones.
      expect(service.questions()).toEqual([]);
    });

    it('sends nothing when no question has an answer', async () => {
      expect(await service.answer([{ picked: [], own: ' ' }])).toBe(false);
      expect(sent).toHaveLength(1);
    });

    it('drops the questions when the person writes their own message instead', async () => {
      answer = () => of({ reply: 'Drafted.', drafts: [], questions: [], usage: {} });
      await service.send('It is about the CLI, due Friday');
      expect(service.questions()).toEqual([]);
    });

    it('holds answers that look like personal data, says they came from the answers, and sends them once confirmed', async () => {
      answer = () =>
        throwError(
          () =>
            new HttpErrorResponse({
              status: 409,
              error: { error: 'x', kinds: ['email'], in_message: true, draft_ids: [] },
            }),
        );
      expect(await service.answer([{ picked: [], own: 'mail jan@example.org' }])).toBe(false);
      expect(service.held()?.source).toBe('answers');
      expect(service.questions()).toEqual(asked);

      answer = () => of({ reply: 'Drafted.', drafts: [], questions: [], usage: {} });
      expect(await service.sendHeld()).toBe(true);
      expect(sent.at(-1)?.acknowledge_personal_data).toBe(true);
      expect(sent.at(-1)?.messages.at(-1)?.content).toContain('mail jan@example.org');
    });

    it('explains a rejected answers message and keeps the questions to shorten and resend', async () => {
      answer = () =>
        throwError(
          () => new HttpErrorResponse({ status: 422, error: { error: 'A message is too long' } }),
        );
      expect(await service.answer([{ picked: ['The API'], own: 'x' }])).toBe(false);
      expect(service.error()).not.toBeNull();
      expect(service.questions()).toEqual(asked);
      expect(service.messages()).toHaveLength(2);
    });

    it('keeps the questions when sending the answers fails, so they can be sent again', async () => {
      answer = () => throwError(() => new HttpErrorResponse({ status: 502 }));
      expect(await service.answer([{ picked: ['The API'], own: '' }])).toBe(false);
      expect(service.questions()).toEqual(asked);
    });

    it('forgets the questions when the conversation is cleared', () => {
      service.reset();
      expect(service.questions()).toEqual([]);
      service.open('alpha');
      expect(service.questions()).toEqual([]);
    });
  });

  describe('when the session ends under a message', () => {
    const sessionEnded = () =>
      throwError(() => new HttpErrorResponse({ status: 401, error: { error: 'Sign in' } }));
    const flush = () => new Promise<void>((resolve) => setTimeout(resolve));

    /** A fresh page load: nothing in memory, only what the browser stored. */
    function reload(): ConversationService {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          { provide: ContextService, useValue: { building, ensureReady, stop } },
          {
            provide: ChatService,
            useValue: {
              send: (request: ChatRequest) => {
                sent.push(JSON.parse(JSON.stringify(request)) as ChatRequest);
                return answer();
              },
            },
          },
        ],
      });
      const reloaded = TestBed.inject(ConversationService);
      reloaded.open('alpha');
      return reloaded;
    }

    it('keeps the words in the box and asks to sign in, adding nothing to the conversation', async () => {
      answer = sessionEnded;
      service.setComposer('Plan the migration');

      expect(await service.send(service.composer())).toBe(false);

      expect(service.composer()).toBe('Plan the migration');
      expect(service.messages()).toEqual([]);
      expect(service.signInNeeded()).toBe(true);
      expect(service.error()).toBe(SESSION_ENDED_MESSAGE);
      expect(service.held()).toBeNull();
    });

    it('stores the message before it is sent, so it is already safe if the page is left mid-send', async () => {
      const reply = new Subject<ChatResponse>();
      answer = () => reply;
      const sending = service.send('Plan the migration');

      expect(storage.load('alpha')?.outbox).toEqual({
        id: expect.any(String),
        text: 'Plan the migration',
        source: 'box',
      });
      reply.next({ reply: 'r', drafts: [], questions: [], usage: {} });
      await sending;
    });

    it('drops the stored message once the server answers, in the same write that adds it', async () => {
      await service.send('Plan the migration');

      const stored = storage.load('alpha');
      expect(stored?.outbox).toBeUndefined();
      expect(stored?.messages.map((message) => message.content)).toEqual([
        'Plan the migration',
        'Drafted.',
      ]);
    });

    it('sends the kept message again after sign-in, once, with the same id', async () => {
      answer = sessionEnded;
      service.setComposer('Plan the migration');
      await service.send(service.composer());
      const keptId = storage.load('alpha')?.outbox?.id;

      answer = () =>
        of({ reply: 'Drafted.', drafts: [draft('draft-1', 'Plan')], questions: [], usage: {} });
      const afterSignIn = reload();
      await flush();

      expect(sent).toHaveLength(2);
      expect(sent[1].messages).toEqual([{ role: 'user', content: 'Plan the migration' }]);
      expect(afterSignIn.messages().map((message) => message.role)).toEqual(['user', 'assistant']);
      expect(afterSignIn.composer()).toBe('');
      expect(storage.load('alpha')?.outbox).toBeUndefined();
      expect(keptId).toEqual(expect.any(String));

      // A further load finds nothing to send: the message is not added a second time.
      reload();
      await flush();
      expect(sent).toHaveLength(2);
    });

    it('asks to sign in again when the resend finds the session still gone, and keeps the message', async () => {
      answer = sessionEnded;
      await service.send('Plan the migration');

      const stillSignedOut = reload();
      await flush();

      expect(stillSignedOut.signInNeeded()).toBe(true);
      expect(stillSignedOut.messages()).toEqual([]);
      expect(storage.load('alpha')?.outbox?.text).toBe('Plan the migration');
    });

    it('keeps what was typed while the message was on its way', async () => {
      const reply = new Subject<ChatResponse>();
      answer = () => reply;
      service.setComposer('first');
      const sending = service.send('first');
      service.setComposer('first, and then a second thought');
      reply.next({ reply: 'r', drafts: [], questions: [], usage: {} });
      await sending;

      expect(service.composer()).toBe('first, and then a second thought');
    });

    it('does not resend a message after the person started over', async () => {
      answer = sessionEnded;
      await service.send('Plan the migration');
      service.reset();

      const afterReset = reload();
      await flush();

      expect(sent).toHaveLength(1);
      expect(afterReset.composer()).toBe('');
      expect(storage.load('alpha')).toBeNull();
    });

    it('does not keep a message for a resend when the server refused it for another reason', async () => {
      answer = () => throwError(() => new HttpErrorResponse({ status: 502 }));
      await service.send('Plan the migration');

      expect(service.signInNeeded()).toBe(false);
      expect(storage.load('alpha')?.outbox).toBeUndefined();
    });

    it('sends answers to the assistant questions again too, not only typed messages', async () => {
      answer = () =>
        of({
          reply: 'Which part?',
          drafts: [],
          questions: [
            { question: 'Which part?', options: ['The API', 'The UI'], multi_select: false },
          ],
          usage: {},
        });
      await service.send('A wish');
      answer = sessionEnded;
      await service.answer([{ picked: ['The API'], own: '' }]);
      expect(storage.load('alpha')?.outbox?.source).toBe('answers');

      answer = () => of({ reply: 'Drafted.', drafts: [], questions: [], usage: {} });
      const afterSignIn = reload();
      await flush();

      expect(afterSignIn.messages().at(-2)?.content).toContain('The API');
      expect(afterSignIn.questions()).toEqual([]);
    });
  });
  describe('counting the tokens a conversation costs', () => {
    const tokens = (input: number, output = 0): Tokens => ({
      input_tokens: input,
      output_tokens: output,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    });
    const reply = (drafts: Draft[], input: number, output: number): ChatResponse => ({
      reply: 'r',
      drafts,
      questions: [],
      usage: { input_tokens: input, output_tokens: output },
    });

    it('gives a draft the tokens of the reply that made it', async () => {
      answer = () => of(reply([draft('draft-1', 'Move it')], 1200, 300));

      await service.send('A wish');

      expect(service.usageOf('draft-1')).toEqual(tokens(1200, 300));
    });

    it('knows nothing about a draft the conversation never produced', () => {
      expect(service.usageOf('draft-9')).toBeNull();
    });

    it('shares each reply between the drafts that are not tickets yet', async () => {
      answer = () => of(reply([draft('draft-1', 'Move it')], 100, 10));
      await service.send('One');
      service.markCreated('draft-1', { key: 'IMPL-1', url: 'u' });

      answer = () => of(reply([draft('draft-1', 'Move it'), draft('draft-2', 'Fix it')], 60, 20));
      await service.send('Two');

      // The created draft keeps what it had; the whole of the second reply is the other draft's.
      expect(service.usageOf('draft-1')).toEqual(tokens(100, 10));
      expect(service.usageOf('draft-2')).toEqual(tokens(60, 20));
    });

    it('carries the cost of a reply that drafted nothing over to the next draft', async () => {
      answer = () => of(reply([], 300, 30));
      await service.send('A vague wish');
      answer = () => of(reply([draft('draft-1', 'Move it')], 100, 10));
      await service.send('More detail');

      expect(service.usageOf('draft-1')).toEqual(tokens(400, 40));
    });

    it('counts a call made for one draft towards that draft', async () => {
      answer = () => of(reply([draft('draft-1', 'Move it')], 100, 10));
      await service.send('A wish');

      service.spendOnDraft('draft-1', { input_tokens: 40, output_tokens: 5 });

      expect(service.usageOf('draft-1')).toEqual(tokens(140, 15));
    });

    it('does not count the reply of a turn that failed', async () => {
      answer = () => throwError(() => new HttpErrorResponse({ status: 502 }));
      await service.send('A wish');
      answer = () => of(reply([draft('draft-1', 'Move it')], 100, 10));
      await service.send('Again');

      expect(service.usageOf('draft-1')).toEqual(tokens(100, 10));
    });

    it('remembers the tokens across a reload', async () => {
      answer = () => of(reply([draft('draft-1', 'Move it')], 100, 10));
      await service.send('A wish');

      service.open('alpha');

      expect(service.usageOf('draft-1')).toEqual(tokens(100, 10));
    });

    it('drops a discarded draft’s tokens, and gives them back when the discard is undone', async () => {
      answer = () => of(reply([draft('draft-1', 'Move it')], 100, 10));
      await service.send('A wish');

      service.removeDraft('draft-1');
      expect(service.usageOf('draft-1')).toBeNull();
      service.undoDiscard();

      expect(service.usageOf('draft-1')).toEqual(tokens(100, 10));
    });

    it('starts from nothing when the conversation is cleared', async () => {
      answer = () => of(reply([draft('draft-1', 'Move it')], 100, 10));
      await service.send('A wish');

      service.reset();
      answer = () => of(reply([draft('draft-1', 'Another')], 5, 1));
      await service.send('A new wish');

      expect(service.usageOf('draft-1')).toEqual(tokens(5, 1));
    });
  });
});
