import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import type { ChatRequest } from '../../core/chat.model';
import { ChatService } from '../../core/chat.service';
import { ConversationService } from '../../core/conversation.service';
import type { Product } from '../../core/product.model';
import { ChatPanel } from './chat-panel';

const product: Product = {
  id: 'alpha',
  name: 'Alpha',
  project_key: 'IMPL',
  board_id: 41,
  ticket_types: ['task'],
};

describe('ChatPanel', () => {
  let sent: ChatRequest[];

  function render() {
    sent = [];
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ChatService,
          useValue: {
            send: (request: ChatRequest) => {
              sent.push(request);
              return of({ reply: 'Drafted a task.', drafts: [] });
            },
          },
        },
      ],
    });
    localStorage.clear();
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
});
