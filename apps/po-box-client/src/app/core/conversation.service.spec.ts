import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import type { ChatRequest, ChatResponse, Draft } from './chat.model';
import { ChatService } from './chat.service';
import { ConversationStorage } from './conversation-storage';
import { ConversationService, MAX_MESSAGES } from './conversation.service';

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

  beforeEach(() => {
    sent = [];
    answer = () => of({ reply: 'Drafted.', drafts: [draft('draft-1', 'Move it')] });
    TestBed.configureTestingModule({
      providers: [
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

    answer = () => of({ reply: 'Changed.', drafts: [draft('draft-1', 'Move it, faster')] });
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

    answer = () => of({ reply: 'ok', drafts: [] });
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
    reply.next({ reply: 'r', drafts: [] });
    await first;
    expect(sent).toHaveLength(1);
  });

  it('stops before the conversation goes past what the server accepts', async () => {
    for (let n = 0; n < MAX_MESSAGES / 2; n++) {
      answer = () => of({ reply: 'r', drafts: [] });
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

  it('removes a draft and the record that it was created', async () => {
    await service.send('I need a task');
    service.markCreated('draft-1', { key: 'IMPL-100', url: 'u' });
    service.removeDraft('draft-1');

    expect(service.drafts()).toEqual([]);
    expect(service.created()).toEqual({});
    expect(storage.load('alpha')?.drafts).toEqual([]);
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
              in_drafts: false,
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
        inDrafts: false,
      });
      // Not an error to show as one: the panel asks the person to confirm instead.
      expect(service.error()).toBeNull();
      expect(service.messages()).toEqual([]);
      expect(sent[0].acknowledge_personal_data).toBe(false);
    });

    it('sends the held message once the person confirms, saying they were told', async () => {
      answer = conflict;
      await service.send('mail jan@example.org');
      answer = () => of({ reply: 'ok', drafts: [] });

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
              error: { error: 'x', kinds: ['email'], in_message: false, in_drafts: true },
            }),
        );

      await service.send('go on');

      expect(service.held()).toEqual({
        text: 'go on',
        kinds: ['email'],
        inMessage: false,
        inDrafts: true,
      });
    });
  });

  describe('editing a draft by hand', () => {
    beforeEach(async () => {
      await service.send('I need a task');
    });

    it('replaces only that draft and remembers the edit across a reload', () => {
      answer = () => of({ reply: 'unused', drafts: [] });
      service.drafts.update((drafts) => [...drafts, draft('draft-2', 'Other')]);

      service.updateDraft(draft('draft-1', 'Move it to the new host'));

      expect(service.drafts().map((d) => d.title)).toEqual(['Move it to the new host', 'Other']);
      expect(storage.load('alpha')?.drafts[0].title).toBe('Move it to the new host');
    });

    it('sends the edited draft with the next message, so the assistant continues from it', async () => {
      service.updateDraft(draft('draft-1', 'Move it to the new host'));
      answer = () => of({ reply: 'Noted.', drafts: [] });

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
});
