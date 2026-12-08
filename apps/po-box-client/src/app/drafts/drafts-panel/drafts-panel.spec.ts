import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { NEVER, of, throwError } from 'rxjs';
import type { Draft, Template } from '../../core/chat.model';
import { ChatService } from '../../core/chat.service';
import { ConversationService } from '../../core/conversation.service';
import { DraftReadinessService } from '../../core/draft-readiness.service';
import { PageScroll } from '../../core/page-scroll';
import type { Product } from '../../core/product.model';
import { TemplateService } from '../../core/template.service';
import { DraftsPanel } from './drafts-panel';

const product: Product = {
  id: 'alpha',
  name: 'Alpha',
  summary: 's',
  kind: 'product',
  project_key: 'IMPL',
  board_id: 41,
  ticket_types: ['task'],
};

const taskTemplate: Template = {
  ticket_type: 'task',
  label: 'Task',
  when_to_use: 'Work to do.',
  fields: [{ key: 'context', label: 'Context', kind: 'text', optional: false, hint: '' }],
};

const task = (id: string, title: string): Draft => ({
  id,
  ticket_type: 'task',
  title,
  fields: [{ key: 'context', text: 'Some context', items: [] }],
});

describe('DraftsPanel', () => {
  let reply: Draft[];
  let revealDraft: jest.Mock;

  function render(templates = of([taskTemplate])) {
    revealDraft = jest.fn();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: TemplateService, useValue: { list: () => templates } },
        { provide: DraftReadinessService, useValue: { check: () => NEVER } },
        { provide: PageScroll, useValue: { revealDraft } },
        {
          provide: ChatService,
          useValue: {
            send: () => of({ reply: 'Done.', drafts: reply, questions: [] }),
          },
        },
      ],
    });
    localStorage.clear();
    TestBed.inject(ConversationService).open('alpha');
    const fixture = TestBed.createComponent(DraftsPanel);
    fixture.componentRef.setInput('product', product);
    fixture.detectChanges();
    return fixture;
  }

  async function replyWith(fixture: ReturnType<typeof render>, drafts: Draft[]): Promise<void> {
    reply = drafts;
    await TestBed.inject(ConversationService).send('Something');
    fixture.detectChanges();
  }

  const marks = (fixture: ReturnType<typeof render>) =>
    [...(fixture.nativeElement as HTMLElement).querySelectorAll('pob-draft-card')].map(
      (card) => card.querySelector('.draft__change')?.textContent.trim() ?? null,
    );

  it('marks the drafts the latest reply added or changed, and leaves the others unmarked', async () => {
    const fixture = render();
    await replyWith(fixture, [task('a', 'Move it'), task('b', 'Fix it')]);
    expect(marks(fixture)).toEqual(['New', 'New']);

    await replyWith(fixture, [task('a', 'Move it now'), task('b', 'Fix it')]);
    expect(marks(fixture)).toEqual(['Updated', null]);
  });

  it('gives each card the id the jumps look for, and the column its own', async () => {
    const fixture = render();
    await replyWith(fixture, [task('a', 'Move it')]);
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('#pob-draft-a')?.tagName).toBe('POB-DRAFT-CARD');
    expect(host.querySelector('#pob-drafts')).not.toBeNull();
  });

  it('keeps the drafts column, which says why, when the templates fail to load', async () => {
    const fixture = render(throwError(() => new Error('down')));
    await replyWith(fixture, [task('a', 'Move it')]);
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('#pob-draft-a')).toBeNull();
    expect(host.querySelector('#pob-drafts')?.textContent).toContain(
      'Unable to load the ticket templates.',
    );
  });

  it('jumps from the overview to a draft through the page', async () => {
    const fixture = render();
    await replyWith(fixture, [task('a', 'Move it'), task('b', 'Fix it')]);
    const host = fixture.nativeElement as HTMLElement;
    const jump = [...host.querySelectorAll('pob-drafts-overview button')].find((b) =>
      b.textContent.includes('Fix it'),
    ) as HTMLButtonElement | undefined;
    jump?.click();
    expect(revealDraft).toHaveBeenCalledWith('b');
  });
});
