import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { of, Subject, throwError } from 'rxjs';
import type { Draft, TicketPreview } from '../../core/chat.model';
import { ConversationService } from '../../core/conversation.service';
import { EpicService } from '../../core/epic.service';
import { JiraConnectionService } from '../../core/jira-connection.service';
import { SessionService } from '../../core/session.service';
import type { Product } from '../../core/product.model';
import { RecentEpics } from '../../core/recent-epics.service';
import { TicketService } from '../../core/ticket.service';
import type { Tokens } from '../../core/token-usage.service';
import { EpicPicker } from '../epic-picker/epic-picker';
import { TicketCreation } from './ticket-creation';

const product: Product = {
  id: 'alpha',
  name: 'Alpha',
  summary: 's',
  kind: 'product',
  boards: ['IMPL'],
};
const draft: Draft = { id: 'draft-1', ticket_type: 'task', title: 'Move it', fields: [] };
const epic = { key: 'IMPL-2', summary: 'XNAT to FAIR Data Point' };
/** What the epic suggestion call cost. */
const suggestionUsage = { input_tokens: 40, output_tokens: 10 };
/** What the conversation had cost for the draft before it was created. */
const conversationTokens: Tokens = {
  input_tokens: 1200,
  output_tokens: 300,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
};

const ready: TicketPreview = {
  ready: true,
  problems: [],
  project_key: 'IMPL',
  issue_type: 'Task',
  reporter: 'Olivia Owner',
  epic,
  labels: ['po-box'],
};

describe('TicketCreation', () => {
  let suggest: jest.Mock;
  let preview: jest.Mock;
  let create: jest.Mock;
  let spendOnDraft: jest.Mock;
  let usageOf: jest.Mock;

  let connected: boolean;
  let login: jest.Mock;
  let reload: jest.Mock;

  function render(signedIn = true) {
    connected = signedIn;
    login = jest.fn();
    reload = jest.fn();
    suggest = jest.fn(() => of({ epic, usage: suggestionUsage }));
    spendOnDraft = jest.fn();
    usageOf = jest.fn(() => conversationTokens);
    preview = jest.fn((_p: string, _d: Draft, epicKey: string | null) =>
      of(
        epicKey === null
          ? { ...ready, ready: false, epic: null, problems: ['Choose the epic'] }
          : ready,
      ),
    );
    create = jest.fn(() => of({ key: 'IMPL-100', url: 'https://jira.example/browse/IMPL-100' }));
    TestBed.configureTestingModule({
      providers: [
        {
          provide: JiraConnectionService,
          useValue: {
            connection: { isLoading: () => false, hasValue: () => true },
            connected: () => connected,
            reload,
          },
        },
        { provide: SessionService, useValue: { login } },
        { provide: ConversationService, useValue: { spendOnDraft, usageOf } },
        { provide: EpicService, useValue: { suggest, list: () => of({ items: [], total: 0 }) } },
        {
          provide: TicketService,
          useValue: { preview, create, newAttemptKey: () => 'attempt-1' },
        },
      ],
    });
    const fixture = TestBed.createComponent(TicketCreation);
    fixture.componentRef.setInput('product', product);
    fixture.componentRef.setInput('draft', draft);
    fixture.detectChanges();
    return fixture;
  }

  const host = (fixture: ReturnType<typeof render>): HTMLElement =>
    fixture.nativeElement as HTMLElement;

  const button = (
    fixture: ReturnType<typeof render>,
    label: string,
  ): HTMLButtonElement | undefined =>
    [...host(fixture).querySelectorAll('button')].find((b) => b.textContent.includes(label));

  async function open(fixture: ReturnType<typeof render>): Promise<void> {
    button(fixture, 'Create in Jira')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('asks for nothing until the person opens it', () => {
    const fixture = render();
    expect(suggest).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
    expect(button(fixture, 'Create in Jira')).toBeDefined();
  });

  it('suggests an epic but does not choose it, and cannot create without one', async () => {
    const fixture = render();
    await open(fixture);

    expect(host(fixture).textContent).toContain('Suggested: IMPL-2');
    expect(host(fixture).textContent).toContain('Choose the epic');
    expect(button(fixture, 'Create ticket')?.disabled).toBe(true);
    expect(create).not.toHaveBeenCalled();
  });

  it('tells the epic picker to name boards only for a product with several', async () => {
    const namesBoards = async (boards: string[]): Promise<boolean> => {
      TestBed.resetTestingModule();
      const fixture = render();
      fixture.componentRef.setInput('product', { ...product, boards });
      await open(fixture);
      return (
        fixture.debugElement.query(By.directive(EpicPicker)).componentInstance as EpicPicker
      ).namesBoards();
    };

    expect(await namesBoards(['IMPL'])).toBe(false);
    expect(await namesBoards(['IMG', 'IMPL'])).toBe(true);
  });

  it('still lets the person choose an epic when the suggestion fails for any reason', async () => {
    const fixture = render();
    suggest.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 502, error: { error: 'Model down' } })),
    );
    await open(fixture);

    expect(host(fixture).textContent).not.toContain('Suggested:');
    expect(host(fixture).textContent).not.toContain('No epic is an obvious fit');
    expect(host(fixture).querySelector('pob-epic-picker')).not.toBeNull();
  });

  it('shows exactly what will be created and by whom once the suggestion is accepted', async () => {
    const fixture = render();
    await open(fixture);
    button(fixture, 'Use IMPL-2')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const text = host(fixture).textContent;
    expect(text).toContain('This creates a Task on the IMPL board under');
    expect(text).toContain('IMPL-2');
    expect(text).toContain('reported by');
    expect(text).toContain('Olivia Owner');
    expect(button(fixture, 'Create ticket')?.disabled).toBe(false);
    // Accepting a suggestion is not creating.
    expect(create).not.toHaveBeenCalled();
  });

  describe('to be refined with Implementation Team', () => {
    const flag = (fixture: ReturnType<typeof render>) =>
      host(fixture).querySelector<HTMLInputElement>('.creation__flag input[type=checkbox]');

    it('is offered at the top of the open step, before the epic, and not before it is opened', async () => {
      const fixture = render();
      expect(flag(fixture)).toBeNull();

      await open(fixture);

      const checkbox = flag(fixture);
      expect(checkbox?.checked).toBe(false);
      expect(host(fixture).querySelector('.creation__flag label')?.textContent).toContain(
        'To be refined with Implementation Team',
      );
      const parts = [...host(fixture).querySelectorAll('.creation > *')];
      const flagAt = parts.findIndex((part) => part.classList.contains('creation__flag'));
      const epicAt = parts.findIndex((part) => part.textContent.includes('1. Epic'));
      expect(flagAt).toBe(0);
      expect(epicAt).toBeGreaterThan(flagAt);
    });

    it('is shown checked for a draft that was flagged', async () => {
      const fixture = render();
      fixture.componentRef.setInput('draft', { ...draft, to_be_refined: true });
      await open(fixture);

      expect(flag(fixture)?.checked).toBe(true);
    });

    it('hands the new state over when it is ticked, and creates nothing', async () => {
      const fixture = render();
      const flagged: boolean[] = [];
      fixture.componentInstance.toBeRefinedChanged.subscribe((value) => flagged.push(value));
      await open(fixture);

      flag(fixture)?.click();

      expect(flagged).toEqual([true]);
      expect(create).not.toHaveBeenCalled();
    });

    it('does not ask the assistant for another epic when only the flag changes, but does when the content does', async () => {
      const fixture = render();
      await open(fixture);
      expect(suggest).toHaveBeenCalledTimes(1);

      fixture.componentRef.setInput('draft', { ...draft, to_be_refined: true });
      fixture.detectChanges();
      await fixture.whenStable();
      expect(suggest).toHaveBeenCalledTimes(1);

      fixture.componentRef.setInput('draft', { ...draft, to_be_refined: true, title: 'Moved' });
      fixture.detectChanges();
      await fixture.whenStable();
      expect(suggest).toHaveBeenCalledTimes(2);
    });
  });

  it('names the labels the server says the issue will carry, including ToBeRefined', async () => {
    const fixture = render();
    preview.mockImplementation(() => of({ ...ready, labels: ['po-box', 'ToBeRefined'] }));
    await open(fixture);
    button(fixture, 'Use IMPL-2')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(host(fixture).textContent).toContain('Labels: po-box, ToBeRefined');
  });

  it('names the story points the issue will carry', async () => {
    const fixture = render();
    preview.mockImplementation(() => of({ ...ready, story_points: 5 }));
    await open(fixture);
    button(fixture, 'Use IMPL-2')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host(fixture).textContent).toContain('Story points: 5');
  });

  it('says nothing about story points when the issue carries none', async () => {
    const fixture = render();
    await open(fixture);
    button(fixture, 'Use IMPL-2')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host(fixture).textContent).not.toContain('Story points');
  });

  it('creates with the chosen epic and emits the ticket', async () => {
    const fixture = render();
    const created: unknown[] = [];
    fixture.componentInstance.created.subscribe((ticket) => created.push(ticket));
    await open(fixture);
    button(fixture, 'Use IMPL-2')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    button(fixture, 'Create ticket')?.click();
    await fixture.whenStable();

    expect(create).toHaveBeenCalledWith('alpha', draft, 'IMPL-2', 'attempt-1', conversationTokens);
    expect(created).toEqual([{ key: 'IMPL-100', url: 'https://jira.example/browse/IMPL-100' }]);
  });

  it('creates without token counts when the conversation has none for the draft', async () => {
    const fixture = render();
    usageOf.mockReturnValue(null);
    await open(fixture);
    button(fixture, 'Use IMPL-2')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    button(fixture, 'Create ticket')?.click();
    await fixture.whenStable();

    expect(create).toHaveBeenCalledWith('alpha', draft, 'IMPL-2', 'attempt-1', null);
  });

  it('counts what the epic suggestion cost towards the draft, once per suggestion', async () => {
    const fixture = render();
    await open(fixture);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(suggest).toHaveBeenCalledTimes(1);
    expect(spendOnDraft).toHaveBeenCalledTimes(1);
    expect(spendOnDraft).toHaveBeenCalledWith('draft-1', suggestionUsage);
  });

  it('shows why creating failed and retries with the same attempt key', async () => {
    const fixture = render();
    await open(fixture);
    button(fixture, 'Use IMPL-2')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    create.mockReturnValueOnce(
      throwError(
        () => new HttpErrorResponse({ status: 502, error: { error: 'Jira is unavailable' } }),
      ),
    );
    button(fixture, 'Create ticket')?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host(fixture).textContent).toContain('Jira is unavailable');

    button(fixture, 'Create ticket')?.click();
    await fixture.whenStable();

    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[1][3]).toBe(create.mock.calls[0][3]);
  });

  it('lets the person change the epic', async () => {
    const fixture = render();
    await open(fixture);
    button(fixture, 'Use IMPL-2')?.click();
    fixture.detectChanges();
    button(fixture, 'Change epic')?.click();
    fixture.detectChanges();

    expect(host(fixture).textContent).toContain('Suggested: IMPL-2');
  });

  it('asks the person to sign in again when their Atlassian sign-in has ended, and checks nothing until then', async () => {
    const fixture = render(false);
    await open(fixture);

    expect(host(fixture).textContent).toContain('Sign in with Atlassian again');
    expect(suggest).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
    expect(button(fixture, 'Create ticket')).toBeUndefined();

    button(fixture, 'Sign in with Atlassian')?.click();
    expect(login).toHaveBeenCalledTimes(1);
  });

  it('asks again whether they are signed in when creating says they are not', async () => {
    const fixture = render();
    await open(fixture);
    button(fixture, 'Use IMPL-2')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    create.mockReturnValueOnce(
      throwError(
        () =>
          new HttpErrorResponse({ status: 412, error: { error: 'Sign in to Jira to continue' } }),
      ),
    );
    button(fixture, 'Create ticket')?.click();
    await fixture.whenStable();

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('closes without creating anything on Cancel, and starts afresh when opened again', async () => {
    const fixture = render();
    await open(fixture);
    button(fixture, 'Use IMPL-2')?.click();
    fixture.detectChanges();

    button(fixture, 'Cancel')?.click();
    fixture.detectChanges();

    expect(button(fixture, 'Create in Jira')).toBeDefined();
    expect(button(fixture, 'Create ticket')).toBeUndefined();
    await open(fixture);
    expect(host(fixture).textContent).toContain('Suggested: IMPL-2');
    expect(create).not.toHaveBeenCalled();
  });

  it('offers the epic the last ticket went under, beside the suggestion, without choosing it', async () => {
    const fixture = render();
    TestBed.inject(RecentEpics).remember('alpha', {
      key: 'IMPL-1',
      summary: 'Metadata automation',
    });
    await open(fixture);

    expect(host(fixture).textContent).toContain('Used last: IMPL-1');
    expect(host(fixture).textContent).toContain('Choose the epic');
  });

  it('names the epic on each button, so the suggested and last-used epics are told apart', async () => {
    const fixture = render();
    TestBed.inject(RecentEpics).remember('alpha', {
      key: 'IMPL-1',
      summary: 'Metadata automation',
    });
    await open(fixture);

    expect(button(fixture, 'Use IMPL-2')).toBeDefined();
    expect(button(fixture, 'Use IMPL-1')).toBeDefined();
    expect(button(fixture, 'Use this epic')).toBeUndefined();
  });

  it('does not offer the last epic until the suggestion has loaded', async () => {
    const fixture = render();
    TestBed.inject(RecentEpics).remember('alpha', {
      key: 'IMPL-1',
      summary: 'Metadata automation',
    });
    const pending = new Subject<{ epic: typeof epic }>();
    suggest.mockReturnValue(pending);
    // Not open(): waiting for stability would wait for the suggestion this test holds back.
    button(fixture, 'Create in Jira')?.click();
    fixture.detectChanges();

    expect(host(fixture).textContent).toContain('Finding the epic that fits best');
    expect(host(fixture).textContent).not.toContain('Used last');

    pending.next({ epic });
    pending.complete();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host(fixture).textContent).toContain('Suggested: IMPL-2');
    expect(host(fixture).textContent).toContain('Used last: IMPL-1');
  });

  it('does not offer the last epic twice when it is also the suggestion', async () => {
    const fixture = render();
    TestBed.inject(RecentEpics).remember('alpha', epic);
    await open(fixture);

    expect(host(fixture).textContent).toContain('Suggested: IMPL-2');
    expect(host(fixture).textContent).not.toContain('Used last');
  });

  it('remembers the epic a created ticket went under', async () => {
    const fixture = render();
    await open(fixture);
    button(fixture, 'Use IMPL-2')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    button(fixture, 'Create ticket')?.click();
    await fixture.whenStable();

    expect(TestBed.inject(RecentEpics).lastUsed('alpha')).toEqual(epic);
  });

  describe('the buttons that end the step', () => {
    it('puts Create ticket and Cancel side by side, in one row', async () => {
      const fixture = render();
      await open(fixture);
      const row = host(fixture).querySelector('.creation__actions');
      const labels = [...(row?.querySelectorAll('button') ?? [])].map((b) => b.textContent.trim());
      expect(labels).toEqual(['Create ticket', 'Cancel']);
    });

    it('offers only Cancel, and says so, when the ticket cannot be checked against Jira', async () => {
      const fixture = render();
      preview.mockImplementation(() => throwError(() => new HttpErrorResponse({ status: 502 })));
      await open(fixture);
      expect(host(fixture).textContent).toContain('Unable to check the ticket against Jira.');
      expect(button(fixture, 'Create ticket')).toBeUndefined();
      expect(button(fixture, 'Cancel')).toBeDefined();
    });

    it('lets the card around it know when it opens and closes', async () => {
      const fixture = render();
      const changes: boolean[] = [];
      fixture.componentInstance.open.subscribe((open) => changes.push(open));
      await open(fixture);
      button(fixture, 'Cancel')?.click();
      fixture.detectChanges();
      expect(changes).toEqual([true, false]);
    });
  });
});
