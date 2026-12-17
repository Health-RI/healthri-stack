import type { Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Subject, of, throwError } from 'rxjs';
import type { ChatRequest, ChatResponse } from '../../core/chat.model';
import { ChatService } from '../../core/chat.service';
import { ConversationService } from '../../core/conversation.service';
import { PageScroll, type ViewPosition } from '../../core/page-scroll';
import { ReplyArrival } from '../../core/reply-arrival';
import type { Product } from '../../core/product.model';
import { TabTitleNotifier } from '../../core/tab-title-notifier';
import { ChatPanel } from './chat-panel';

const product: Product = {
  id: 'alpha',
  name: 'Alpha',
  summary: 's',
  kind: 'product',
  boards: ['IMPL'],
};

describe('ChatPanel', () => {
  let sent: ChatRequest[];
  let sendResult: () => ReturnType<ChatService['send']>;

  function render({
    clearStorage = true,
    extraProviders = [],
  }: { clearStorage?: boolean; extraProviders?: Provider[] } = {}) {
    sent = [];
    sendResult = () => of({ reply: 'Drafted a task.', drafts: [], questions: [], usage: {} });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ChatService,
          useValue: {
            send: (request: ChatRequest) => {
              sent.push(request);
              return sendResult();
            },
          },
        },
        ...extraProviders,
      ],
    });
    if (clearStorage) {
      localStorage.clear();
    }
    TestBed.inject(ConversationService).open('alpha');
    const fixture = TestBed.createComponent(ChatPanel);
    fixture.componentRef.setInput('product', product);
    fixture.detectChanges();
    return fixture;
  }

  const type = (fixture: ReturnType<typeof render>, text: string): HTMLTextAreaElement => {
    const box = (fixture.nativeElement as HTMLElement).querySelector('textarea');
    if (!box) {
      throw new Error('no message box');
    }
    box.value = text;
    box.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    return box;
  };

  it('always shows the data-protection notice', () => {
    const text = (render().nativeElement as HTMLElement).textContent;
    expect(text).toContain('No personal or patient data');
    expect(text).toContain('sent to Claude');
  });

  it('cannot send an empty message', () => {
    const fixture = render();
    const send = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find(
      (b) => b.textContent.trim() === 'Send',
    );
    expect(send?.disabled).toBe(true);
    type(fixture, 'a bug');
    expect(send?.disabled).toBe(false);
  });

  it('sends on Enter, shows both sides of the exchange and clears the box', async () => {
    const fixture = render();
    const box = type(fixture, 'There is a bug');
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(sent).toHaveLength(1);
    const text = (fixture.nativeElement as HTMLElement).textContent;
    expect(text).toContain('There is a bug');
    expect(text).toContain('Drafted a task.');
    expect(box.value).toBe('');
  });

  it('keeps what was typed through a reload, so leaving the page to sign in loses nothing', () => {
    type(render(), 'Plan the migration');
    TestBed.resetTestingModule();

    const reloaded = render({ clearStorage: false });

    expect((reloaded.nativeElement as HTMLElement).querySelector('textarea')?.value).toBe(
      'Plan the migration',
    );
  });

  it('keeps the message in the box when the session has ended, and says it was kept', async () => {
    const fixture = render();
    sendResult = () => throwError(() => new HttpErrorResponse({ status: 401 }));
    const box = type(fixture, 'Plan the migration');
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    await fixture.whenStable();
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    expect(box.value).toBe('Plan the migration');
    expect(host.textContent).toContain('Your message is kept');
    expect(host.querySelector('pob-session-ended-dialog')?.textContent).toContain(
      'Your message was kept',
    );
  });

  it('keeps Shift+Enter for a new line', () => {
    const fixture = render();
    const box = type(fixture, 'line one');
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }));
    expect(sent).toHaveLength(0);
  });

  it('asks before clearing the conversation and the drafts', async () => {
    const fixture = render();
    type(fixture, 'a task').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await fixture.whenStable();
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    const find = (label: string): HTMLButtonElement | undefined =>
      [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === label);

    find('Start over')?.click();
    fixture.detectChanges();
    expect(TestBed.inject(ConversationService).messages()).toHaveLength(2);
    expect(host.textContent).toContain('This clears the conversation and every draft.');

    find('Keep them')?.click();
    fixture.detectChanges();
    expect(TestBed.inject(ConversationService).messages()).toHaveLength(2);

    find('Start over')?.click();
    fixture.detectChanges();
    find('Clear them')?.click();
    fixture.detectChanges();
    expect(TestBed.inject(ConversationService).messages()).toEqual([]);
  });

  describe('while a draft is open for editing', () => {
    it('cannot send, says why, and can again once the edit is closed', () => {
      const fixture = render();
      const conversation = TestBed.inject(ConversationService);
      type(fixture, 'a bug');
      const host = fixture.nativeElement as HTMLElement;
      const send = [...host.querySelectorAll('button')].find(
        (b) => b.textContent.trim() === 'Send',
      );

      conversation.setEditing('draft-1', true);
      fixture.detectChanges();
      expect(send?.disabled).toBe(true);
      expect(host.textContent).toContain('Save or cancel the edit before sending a message');

      conversation.setEditing('draft-1', false);
      fixture.detectChanges();
      expect(send?.disabled).toBe(false);
      expect(host.textContent).not.toContain('Save or cancel the edit');
    });
  });

  describe('a draft the server holds back for possible personal data', () => {
    it('names the draft, not the message, and offers to go back to the draft', async () => {
      const fixture = render();
      sendResult = () =>
        throwError(
          () =>
            new HttpErrorResponse({
              status: 409,
              error: { error: 'x', kinds: ['email'], in_message: false, draft_ids: ['draft-1'] },
            }),
        );
      type(fixture, 'go on').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      await fixture.whenStable();
      fixture.detectChanges();

      const host = fixture.nativeElement as HTMLElement;
      expect(host.textContent).toContain('A draft may contain an email address');
      expect(host.textContent).toContain('nothing has been sent');
      const labels = [...host.querySelectorAll('button')].map((b) => b.textContent.trim());
      expect(labels).toContain('Edit the draft');
      expect(labels).not.toContain('Edit message');
    });

    describe('the button that goes back', () => {
      const draft = (id: string) => ({
        id,
        ticket_type: 'task' as const,
        title: `Draft ${id}`,
        fields: [],
      });

      async function holdFor(draftIds: string[], inMessage = false) {
        const fixture = render();
        const conversation = TestBed.inject(ConversationService);
        conversation.drafts.set([draft('draft-1'), draft('draft-2')]);
        sendResult = () =>
          throwError(
            () =>
              new HttpErrorResponse({
                status: 409,
                error: { error: 'x', kinds: ['email'], in_message: inMessage, draft_ids: draftIds },
              }),
          );
        type(fixture, 'go on').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        await fixture.whenStable();
        fixture.detectChanges();
        const click = (label: string) => {
          [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')]
            .find((b) => b.textContent.trim() === label)
            ?.click();
          fixture.detectChanges();
        };
        return { fixture, conversation, click };
      }

      it('opens the draft that holds the data, instead of only closing the warning', async () => {
        const { fixture, conversation, click } = await holdFor(['draft-2']);

        click('Edit the draft');

        expect([...conversation.editing()]).toEqual(['draft-2']);
        expect(conversation.held()).toBeNull();
        const text = (fixture.nativeElement as HTMLElement).textContent;
        expect(text).not.toContain('may contain');
        // And now the person is told why Send is off, rather than left to wonder.
        expect(text).toContain('You are editing a draft');
      });

      it('says "drafts" and opens each one when more than one holds the data', async () => {
        const { conversation, click } = await holdFor(['draft-1', 'draft-2']);

        click('Edit the drafts');

        expect([...conversation.editing()].sort()).toEqual(['draft-1', 'draft-2']);
      });

      it('leaves the drafts alone when the message holds the data: the person edits the message', async () => {
        const { conversation, click } = await holdFor(['draft-1'], true);

        click('Edit message');

        expect(conversation.editing().size).toBe(0);
        expect(conversation.held()).toBeNull();
      });
    });
  });

  describe('a message the server holds back for possible personal data', () => {
    async function holdOne() {
      const fixture = render();
      sendResult = () =>
        throwError(
          () =>
            new HttpErrorResponse({
              status: 409,
              error: { error: 'x', kinds: ['email', 'phone'] },
            }),
        );
      const box = type(fixture, 'mail jan@example.org');
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      await fixture.whenStable();
      fixture.detectChanges();
      return { fixture, box };
    }

    const find = (fixture: ReturnType<typeof render>, label: string) =>
      [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find(
        (b) => b.textContent.trim() === label,
      );

    it('says what was flagged, that nothing was sent, and keeps the words to edit', async () => {
      const { fixture, box } = await holdOne();

      const text = (fixture.nativeElement as HTMLElement).textContent;
      expect(text).toContain('may contain an email address and a phone number');
      expect(text).toContain('nothing has been sent');
      expect(box.value).toBe('mail jan@example.org');
    });

    it('sends it anyway only when the person says so, then clears the box', async () => {
      const { fixture, box } = await holdOne();
      sendResult = () => of({ reply: 'Drafted a task.', drafts: [], questions: [], usage: {} });

      find(fixture, 'Send anyway')?.click();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(sent.at(-1)?.acknowledge_personal_data).toBe(true);
      expect(box.value).toBe('');
      expect((fixture.nativeElement as HTMLElement).textContent).not.toContain(
        'nothing has been sent',
      );
    });

    it('notes where the page is when the held message is sent anyway', async () => {
      const { fixture } = await holdOne();
      const begin = jest.spyOn(TestBed.inject(ReplyArrival), 'begin');
      sendResult = () => of({ reply: 'Drafted a task.', drafts: [], questions: [], usage: {} });
      find(fixture, 'Send anyway')?.click();
      await fixture.whenStable();
      expect(begin).toHaveBeenCalledTimes(1);
    });

    it('lets the person edit it instead', async () => {
      const { fixture, box } = await holdOne();

      find(fixture, 'Edit message')?.click();
      fixture.detectChanges();

      expect((fixture.nativeElement as HTMLElement).textContent).not.toContain(
        'nothing has been sent',
      );
      expect(box.value).toBe('mail jan@example.org');
      expect(sent).toHaveLength(1);
    });
  });
  describe('questions the assistant asks', () => {
    const button = (fixture: ReturnType<typeof render>, label: string) =>
      [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find(
        (b) => b.textContent.trim() === label,
      );

    async function asked() {
      const fixture = render();
      sendResult = () =>
        of({
          reply: 'A few questions first.',
          drafts: [],
          questions: [
            { question: 'Which part?', options: ['The CLI', 'The API'], multi_select: false },
          ],
          usage: {},
        });
      const box = type(fixture, 'Make metadata easier');
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      await fixture.whenStable();
      fixture.detectChanges();
      return fixture;
    }

    it('shows them under the reply, with the answers to pick from', async () => {
      const root = (await asked()).nativeElement as HTMLElement;
      expect(root.querySelector('pob-clarifying-questions')?.textContent).toContain('Which part?');
      expect(root.querySelectorAll('input[type=radio]')).toHaveLength(2);
    });

    it('sends the picked answer as the next message and leaves the message box alone', async () => {
      const fixture = await asked();
      const root = fixture.nativeElement as HTMLElement;
      const box = type(fixture, 'half-written note');
      sendResult = () => of({ reply: 'Drafted a task.', drafts: [], questions: [], usage: {} });

      const radio = root.querySelector('input[type=radio]') as HTMLInputElement;
      radio.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      button(fixture, 'Send answers')?.click();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(sent.at(-1)?.messages.at(-1)?.content).toContain('1. Which part?\n   The CLI');
      expect(root.querySelector('pob-clarifying-questions')).toBeNull();
      expect(box.value).toBe('half-written note');
    });

    it('notes where the page is when answers go out, and not when none is picked', async () => {
      const fixture = await asked();
      const begin = jest.spyOn(TestBed.inject(ReplyArrival), 'begin');
      button(fixture, 'Send answers')?.click();
      await fixture.whenStable();
      expect(begin).not.toHaveBeenCalled();

      sendResult = () => of({ reply: 'Drafted a task.', drafts: [], questions: [], usage: {} });
      const radio = (fixture.nativeElement as HTMLElement).querySelector(
        'input[type=radio]',
      ) as HTMLInputElement;
      radio.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      button(fixture, 'Send answers')?.click();
      await fixture.whenStable();
      expect(begin).toHaveBeenCalledTimes(1);
    });

    it('keeps the half-written message when held answers are sent anyway', async () => {
      const fixture = await asked();
      const root = fixture.nativeElement as HTMLElement;
      const box = type(fixture, 'half-written note');
      sendResult = () =>
        throwError(
          () =>
            new HttpErrorResponse({
              status: 409,
              error: { error: 'x', kinds: ['email'], in_message: true, draft_ids: [] },
            }),
        );
      const own = root.querySelector(
        'pob-clarifying-questions input[type=text]',
      ) as HTMLInputElement;
      own.value = 'mail jan@example.org';
      own.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      button(fixture, 'Send answers')?.click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(button(fixture, 'Edit answers')).toBeDefined();

      sendResult = () => of({ reply: 'Drafted a task.', drafts: [], questions: [], usage: {} });
      button(fixture, 'Send anyway')?.click();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(sent.at(-1)?.acknowledge_personal_data).toBe(true);
      expect(box.value).toBe('half-written note');
    });

    it('cannot be answered while a draft is open for editing or a message is held', async () => {
      const fixture = await asked();
      const root = fixture.nativeElement as HTMLElement;
      const conversation = TestBed.inject(ConversationService);
      const fieldset = () =>
        root.querySelector('pob-clarifying-questions fieldset') as HTMLFieldSetElement;
      expect(fieldset().disabled).toBe(false);

      conversation.setEditing('draft-1', true);
      fixture.detectChanges();
      expect(fieldset().disabled).toBe(true);
      conversation.setEditing('draft-1', false);
      fixture.detectChanges();
      expect(fieldset().disabled).toBe(false);

      conversation.held.set({
        text: 'x',
        kinds: ['email'],
        inMessage: true,
        draftIds: [],
        source: 'box',
      });
      fixture.detectChanges();
      expect(fieldset().disabled).toBe(true);
    });

    it('shows no questions when the reply asks none', async () => {
      const fixture = render();
      type(fixture, 'Move the catalogue').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter' }),
      );
      await fixture.whenStable();
      fixture.detectChanges();
      expect(
        (fixture.nativeElement as HTMLElement).querySelector('pob-clarifying-questions'),
      ).toBeNull();
    });
  });

  describe('when a reply arrives', () => {
    let scroll: {
      mark: jest.Mock;
      movedSinceMark: jest.Mock<boolean, []>;
      isFullyInView: jest.Mock<boolean, [Element]>;
      whereIs: jest.Mock<ViewPosition, [Element]>;
      reveal: jest.Mock;
      revealDraft: jest.Mock;
    };
    let notify: jest.Mock;

    function renderWithPage(page: Partial<typeof scroll> = {}) {
      scroll = {
        mark: jest.fn(),
        movedSinceMark: jest.fn(() => false),
        isFullyInView: jest.fn(() => false),
        whereIs: jest.fn((): ViewPosition => 'below'),
        reveal: jest.fn(),
        revealDraft: jest.fn(),
        ...page,
      };
      notify = jest.fn();
      return render({
        extraProviders: [
          { provide: PageScroll, useValue: scroll },
          { provide: TabTitleNotifier, useValue: { notify } },
        ],
      });
    }

    async function sendMessage(fixture: ReturnType<typeof render>, text: string): Promise<void> {
      type(fixture, text).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      await fixture.whenStable();
      fixture.detectChanges();
    }

    const buttonNamed = (fixture: ReturnType<typeof render>, name: string) =>
      [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find((b) =>
        b.textContent.includes(name),
      );

    const task = (title: string) => ({
      id: 'draft-1',
      ticket_type: 'task' as const,
      title,
      fields: [],
    });

    it('shows that it is drafting while the reply is on its way', () => {
      const fixture = renderWithPage();
      TestBed.inject(ConversationService).sending.set(true);
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('pob-reply-pending')).not.toBeNull();
    });

    it('notes where the page is when it opens, and when a message goes out', async () => {
      const fixture = renderWithPage();
      expect(scroll.mark).toHaveBeenCalledTimes(1);
      await sendMessage(fixture, 'A task');
      expect(scroll.mark).toHaveBeenCalledTimes(2);
    });

    it('notes nothing, and keeps an offered reply, when Enter sends nothing', async () => {
      const fixture = renderWithPage({ movedSinceMark: jest.fn(() => true) });
      await sendMessage(fixture, 'A task');
      expect(buttonNamed(fixture, 'New reply')).toBeDefined();
      const marks = scroll.mark.mock.calls.length;

      await sendMessage(fixture, '   ');
      expect(scroll.mark).toHaveBeenCalledTimes(marks);
      expect(buttonNamed(fixture, 'New reply')).toBeDefined();
    });

    it('does not move the mark when Enter is pressed again while a reply is on its way', async () => {
      const fixture = renderWithPage();
      const pending = new Subject<ChatResponse>();
      sendResult = () => pending;
      type(fixture, 'A task').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      const marks = scroll.mark.mock.calls.length;

      type(fixture, 'Another').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      expect(scroll.mark).toHaveBeenCalledTimes(marks);
      pending.complete();
    });

    it('scrolls to the reply when the person stayed where they were', async () => {
      const fixture = renderWithPage();
      await sendMessage(fixture, 'A task');
      const messages = fixture.nativeElement.querySelectorAll('.chat__message');
      expect(scroll.reveal).toHaveBeenCalledWith(messages[messages.length - 1]);
      expect(buttonNamed(fixture, 'New reply')).toBeUndefined();
    });

    it('offers a button instead of scrolling when the person scrolled away', async () => {
      const fixture = renderWithPage({ movedSinceMark: jest.fn(() => true) });
      await sendMessage(fixture, 'A task');
      expect(scroll.reveal).not.toHaveBeenCalled();

      const jump = buttonNamed(fixture, 'New reply');
      expect(jump?.textContent).toContain('↓');
      jump?.click();
      fixture.detectChanges();
      expect(scroll.reveal).toHaveBeenCalledWith(expect.any(HTMLElement), { focus: true });
      expect(buttonNamed(fixture, 'New reply')).toBeUndefined();
    });

    it('drops an offered reply on Start over', async () => {
      const fixture = renderWithPage({ movedSinceMark: jest.fn(() => true) });
      await sendMessage(fixture, 'A task');
      buttonNamed(fixture, 'Start over')?.click();
      fixture.detectChanges();
      buttonNamed(fixture, 'Clear them')?.click();
      fixture.detectChanges();
      expect(buttonNamed(fixture, 'New reply')).toBeUndefined();
    });

    it('drops an offered reply when the panel moves to another product', async () => {
      const fixture = renderWithPage({ movedSinceMark: jest.fn(() => true) });
      await sendMessage(fixture, 'A task');
      fixture.componentRef.setInput('product', { ...product, id: 'beta', name: 'Beta' });
      fixture.detectChanges();
      expect(buttonNamed(fixture, 'New reply')).toBeUndefined();
    });

    it('asks for a note in the tab title once per reply, not when a draft is edited', async () => {
      const fixture = renderWithPage();
      sendResult = () =>
        of({ reply: 'Drafted a task.', drafts: [task('Move it')], questions: [], usage: {} });
      await sendMessage(fixture, 'A task');
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith('New reply');

      TestBed.inject(ConversationService).updateDraft(task('Move it by hand'));
      fixture.detectChanges();
      await fixture.whenStable();
      expect(notify).toHaveBeenCalledTimes(1);
    });

    it('fades in only the messages of the latest exchange', async () => {
      const fixture = renderWithPage();
      await sendMessage(fixture, 'First');
      await sendMessage(fixture, 'Second');
      const isNew = [...fixture.nativeElement.querySelectorAll('.chat__message')].map((li) =>
        (li as HTMLElement).classList.contains('chat__message--new'),
      );
      expect(isNew).toEqual([false, false, true, true]);
    });

    it('links the drafts the reply added or changed, and jumps to one', async () => {
      const fixture = renderWithPage();
      sendResult = () =>
        of({ reply: 'Drafted a task.', drafts: [task('Move it')], questions: [], usage: {} });
      await sendMessage(fixture, 'A task');
      const changes = () =>
        fixture.nativeElement.querySelector(
          '[aria-label="Drafts this reply changed"]',
        ) as HTMLElement | null;
      expect(changes()?.textContent).toContain('New');
      expect(changes()?.textContent).toContain('Move it');

      sendResult = () =>
        of({ reply: 'Renamed it.', drafts: [task('Move it now')], questions: [], usage: {} });
      await sendMessage(fixture, 'Rename it');
      expect(changes()?.textContent).toContain('Updated');
      buttonNamed(fixture, 'Move it now')?.click();
      expect(scroll.revealDraft).toHaveBeenCalledWith('draft-1');

      sendResult = () =>
        of({
          reply: 'Nothing to change.',
          drafts: [task('Move it now')],
          questions: [],
          usage: {},
        });
      await sendMessage(fixture, 'Thanks');
      expect(changes()).toBeNull();
    });
  });
});
