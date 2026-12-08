import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  type Signal,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
  viewChildren,
} from '@angular/core';
import { Banner, Button, TextField } from '@health-ri/ui';
import type { Answer } from '../../core/clarification.service';
import { ConversationService, MAX_MESSAGE_CHARS } from '../../core/conversation.service';
import { DRAFT_CHANGE_LABELS } from '../../core/draft-changes';
import { PageScroll } from '../../core/page-scroll';
import { describeHoldSubject, describePersonalData } from '../../core/personal-data';
import type { Product } from '../../core/product.model';
import { NEW_REPLY_NOTE, ReplyArrival } from '../../core/reply-arrival';
import { TabTitleNotifier } from '../../core/tab-title-notifier';
import { ClarifyingQuestions } from '../clarifying-questions/clarifying-questions';
import { DataNotice } from '../data-notice/data-notice';
import { ReplyPending } from '../reply-pending/reply-pending';
import { SessionEndedDialog } from '../session-ended-dialog/session-ended-dialog';

/** The conversation: what was said, a box to say more, and the way to start over. */
@Component({
  selector: 'pob-chat-panel',
  imports: [
    Banner,
    Button,
    TextField,
    ClarifyingQuestions,
    DataNotice,
    ReplyPending,
    SessionEndedDialog,
  ],
  templateUrl: './chat-panel.html',
  styleUrl: './chat-panel.scss',
})
export class ChatPanel {
  protected readonly conversation = inject(ConversationService);
  private readonly scroll = inject(PageScroll);
  protected readonly arrival = inject(ReplyArrival);
  private readonly tabTitle = inject(TabTitleNotifier);
  private readonly injector = inject(Injector);

  readonly product = input.required<Product>();

  protected readonly confirmingReset = signal(false);
  protected readonly maxChars = MAX_MESSAGE_CHARS;
  protected readonly changeLabels = DRAFT_CHANGE_LABELS;
  protected readonly newReplyNote = NEW_REPLY_NOTE;

  private readonly messageElements: Signal<readonly ElementRef<HTMLElement>[]> = viewChildren(
    'message',
    { read: ElementRef },
  );
  private readonly questionsElement: Signal<ElementRef<HTMLElement> | undefined> = viewChild(
    ClarifyingQuestions,
    { read: ElementRef },
  );

  /** The seq of the latest reply: changes only when a reply arrives, not when a draft is edited. */
  private readonly arrivedSeq = computed(() => this.conversation.lastReply()?.seq ?? null);

  constructor() {
    // A conversation is opened (also another product's, in this same panel): nothing is offered
    // from before, and where the page is now stands for where the person is.
    effect(() => {
      this.product();
      untracked(() => {
        this.arrival.begin();
      });
    });
    // A reply came: note it in the tab's title if the person is in another tab, and once it is on
    // the page, bring it into view or offer to.
    effect(() => {
      if (this.arrivedSeq() === null) {
        return;
      }
      untracked(() => {
        this.tabTitle.notify(NEW_REPLY_NOTE);
        afterNextRender(() => this.replyDrawn(), { injector: this.injector });
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.arrival.withdraw();
    });
  }

  /** Whether a message arrived with the latest reply, so it fades in. */
  protected isNew(index: number): boolean {
    const reply = this.conversation.lastReply();
    return reply !== null && index >= reply.firstNewMessage;
  }

  private replyDrawn(): void {
    const reply = this.messageElements().at(-1)?.nativeElement;
    if (reply !== undefined) {
      this.arrival.arrived(reply, this.questionsElement()?.nativeElement);
    }
  }

  /** Jumps to a draft the latest reply added or changed. */
  protected jumpToDraft(draftId: string): void {
    this.scroll.revealDraft(draftId);
  }

  protected onInput(event: Event): void {
    this.conversation.setComposer((event.target as HTMLTextAreaElement).value);
  }

  /** Enter sends; Shift+Enter makes a new line. */
  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void this.submit();
    }
  }

  protected async submit(): Promise<void> {
    if (this.conversation.canSend(this.conversation.composer())) {
      this.arrival.begin();
    }
    // The box is emptied by the conversation once the server has answered, not before.
    await this.conversation.send(this.conversation.composer());
  }

  /** The held message's flags in words, e.g. "an email address and a phone number". */
  protected readonly heldKinds = computed(() =>
    describePersonalData(this.conversation.held()?.kinds ?? []),
  );

  /** What was flagged, as the start of the warning: "This message", "A draft" or both. */
  protected readonly heldSubject = computed(() => {
    const held = this.conversation.held();
    return held === null ? '' : describeHoldSubject(held);
  });

  /** The data is only in drafts, not in the message the person just wrote. */
  private readonly heldInDraftsOnly = computed(() => {
    const held = this.conversation.held();
    return held !== null && held.draftIds.length > 0 && !held.inMessage;
  });

  /**
   * What the "go back" button says: the person goes back to the message (or to their answers,
   * when it was the answers that were held), or to the draft(s).
   */
  protected readonly heldBackLabel = computed(() => {
    if (!this.heldInDraftsOnly()) {
      return this.conversation.held()?.source === 'answers' ? 'Edit answers' : 'Edit message';
    }
    return (this.conversation.held()?.draftIds.length ?? 0) === 1
      ? 'Edit the draft'
      : 'Edit the drafts';
  });

  /**
   * Goes back to what was flagged. When it is only in drafts the button opens them for editing,
   * so it is not a dead end; when the message holds some, the person edits it where they wrote it:
   * the message box, or the answers to the questions, which stay filled in.
   */
  protected goBack(): void {
    if (this.heldInDraftsOnly()) {
      this.conversation.editHeldDrafts();
    } else {
      this.conversation.dismissHeld();
    }
  }

  /** Sends the answers to the assistant's questions; what is in the message box stays there. */
  protected async sendAnswers(answers: Answer[]): Promise<void> {
    if (this.conversation.canAnswer(answers)) {
      this.arrival.begin();
    }
    await this.conversation.answer(answers);
  }

  /**
   * Sends the held message anyway. The conversation empties the box only for a message that came
   * from it: held answers came from the questions form, and the box may hold a half-typed message
   * of its own that was never sent.
   */
  protected async sendHeld(): Promise<void> {
    if (this.conversation.canSendHeld()) {
      this.arrival.begin();
    }
    await this.conversation.sendHeld();
  }

  protected reset(): void {
    this.conversation.reset();
    this.arrival.begin();
    this.confirmingReset.set(false);
  }
}
