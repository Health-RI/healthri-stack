import { Component, DestroyRef, computed, effect, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Banner } from '@health-ri/ui';
import { BoardsPipe } from '../../core/boards.pipe';
import { ConversationService } from '../../core/conversation.service';
import { ProductService } from '../../core/product.service';
import { JiraStatus } from '../jira-status/jira-status';
import { DraftsPanel } from '../../drafts/drafts-panel/drafts-panel';
import { ChatPanel } from '../chat-panel/chat-panel';

/** Said after the boards when there is more than one: the epic chosen picks between them. */
const EPIC_DECIDES = ', depending on the epic you choose';

/** One product's workspace: talk on the left, drafts on the right. */
@Component({
  selector: 'pob-chat-page',
  imports: [Banner, RouterLink, BoardsPipe, ChatPanel, DraftsPanel, JiraStatus],
  templateUrl: './chat-page.html',
  styleUrl: './chat-page.scss',
  host: { '(window:beforeunload)': 'warnOfOpenEdits($event)' },
})
export class ChatPage {
  private readonly productService = inject(ProductService);
  private readonly conversation = inject(ConversationService);

  /** The product's id, from the route (`products/:id`). */
  readonly id = input.required<string>();

  /** How coming back from Atlassian went, from the `?jira=` the server's redirect adds. */
  readonly jira = input<string | undefined>();

  protected readonly epicDecides = EPIC_DECIDES;

  protected readonly products = rxResource({ stream: () => this.productService.list() });

  protected readonly product = computed(() =>
    (this.products.hasValue() ? this.products.value() : []).find(
      (product) => product.id === this.id(),
    ),
  );

  /**
   * Asks the browser to confirm leaving or reloading the page while a draft is open for editing:
   * an edit lives only in its form until it is saved, so a reload would lose it without a word.
   */
  protected warnOfOpenEdits(event: BeforeUnloadEvent): void {
    if (this.conversation.isEditing()) {
      event.preventDefault();
    }
  }

  constructor() {
    // Each product has its own conversation, restored from this browser when there is one.
    effect(() => {
      this.conversation.open(this.id());
    });
    // The service outlives the page, so it has to be told to stop waiting for the text.
    inject(DestroyRef).onDestroy(() => {
      this.conversation.close();
    });
  }
}
