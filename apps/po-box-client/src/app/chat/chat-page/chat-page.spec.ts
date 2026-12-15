import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ChatService } from '../../core/chat.service';
import { ContextService } from '../../core/context.service';
import { ConversationService } from '../../core/conversation.service';
import { EpicService } from '../../core/epic.service';
import { JiraConnectionService } from '../../core/jira-connection.service';
import { SessionService } from '../../core/session.service';
import type { Product } from '../../core/product.model';
import { ProductService } from '../../core/product.service';
import { TemplateService } from '../../core/template.service';
import { TicketService } from '../../core/ticket.service';
import { ChatPage } from './chat-page';

const products: Product[] = [
  {
    id: 'alpha',
    name: 'Alpha',
    summary: 's',
    kind: 'product',
    boards: ['IMPL'],
  },
  {
    id: 'gamma',
    name: 'Gamma',
    summary: 's',
    kind: 'project',
    boards: ['IMG', 'IMPL'],
  },
];

describe('ChatPage', () => {
  function render(id: string) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ProductService, useValue: { list: () => of(products) } },
        { provide: TemplateService, useValue: { list: () => of([]) } },
        { provide: ChatService, useValue: {} },
        { provide: EpicService, useValue: {} },
        { provide: TicketService, useValue: {} },
        {
          provide: JiraConnectionService,
          useValue: {
            connection: {
              hasValue: () => true,
              value: () => ({ connected: true, name: 'Olivia Owner' }),
              error: () => undefined,
              isLoading: () => false,
            },
            connected: () => true,
          },
        },
        { provide: SessionService, useValue: { login: () => undefined } },
      ],
    });
    localStorage.clear();
    const fixture = TestBed.createComponent(ChatPage);
    fixture.componentRef.setInput('id', id);
    fixture.detectChanges();
    return fixture;
  }

  it("shows the product's name, where its tickets go, and starts its conversation", async () => {
    const fixture = render('alpha');
    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent;
    expect(text).toContain('Alpha');
    expect(text).toContain('Tickets go to the IMPL board.');
    expect(text).toContain('Your message');
    expect(TestBed.inject(ConversationService)).toBeTruthy();
  });

  it('names every board the tickets can go to, and says the epic decides, when there is more than one', async () => {
    const fixture = render('gamma');
    await fixture.whenStable();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Tickets go to the IMG or IMPL board, depending on the epic you choose.',
    );
  });

  it('stops waiting for the product text when the person leaves the page', async () => {
    const fixture = render('alpha');
    await fixture.whenStable();
    const stop = jest.spyOn(TestBed.inject(ContextService), 'stop');

    fixture.destroy();

    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('says so for a product that does not exist', async () => {
    const fixture = render('nope');
    await fixture.whenStable();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'There is no product called nope.',
    );
  });

  describe('leaving the page', () => {
    function unload(): Event {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event;
    }

    it('asks the browser to confirm while a draft is open for editing', () => {
      render('alpha');
      TestBed.inject(ConversationService).setEditing('draft-1', true);

      expect(unload().defaultPrevented).toBe(true);
    });

    it('lets the page go without asking when no draft is being edited', () => {
      render('alpha');

      expect(unload().defaultPrevented).toBe(false);
    });
  });
});
