import {
  Component,
  ElementRef,
  Injector,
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
import type { Draft } from '../../core/chat.model';
import { ConversationService, MAX_MESSAGE_CHARS } from '../../core/conversation.service';
import { draftCardId } from '../../core/draft-anchor';
import type { DraftChangeKind } from '../../core/draft-changes';
import { PageScroll } from '../../core/page-scroll';
import { describeHoldSubject, describePersonalData } from '../../core/personal-data';
import type { Product } from '../../core/product.model';
import type { Answer } from '../../core/clarification.service';
import { TabTitleNotifier } from '../../core/tab-title-notifier';
import { ClarifyingQuestions } from '../clarifying-questions/clarifying-questions';
import { DataNotice } from '../data-notice/data-notice';
import { SessionEndedDialog } from '../session-ended-dialog/session-ended-dialog';
import { ReplyPending } from '../reply-pending/reply-pending';

/** What the tab's title says, in front of the app's name, when a reply came while it was hidden. */
const NEW_REPLY_NOTE = 'New reply';

/** A draft the latest reply added or changed, for the links under that reply. */
interface ChangedDraft {
  draft: Draft;
  kind: DraftChangeKind;
}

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
  host: { '(window:scroll)': 'onWindowScroll()' },
})
export class ChatPanel {
  protected readonly conversation = inject(ConversationService);
  private readonly scroll = inject(PageScroll);
  private readonly tabTitle = inject(TabTitleNotifier);
  private readonly injector = inject(Injector);

  readonly product = input.required<Product>();

  protected readonly confirmingReset = signal(false);
  protected readonly maxChars = MAX_MESSAGE_CHARS;

  private readonly messageElements = viewChildren('message', { read: ElementRef });
  private readonly questionsElement = viewChild(ClarifyingQuestions, { read: ElementRef });

  /**
   * Where the newest reply is, when it came while the person had scrolled elsewhere: the page then
   * offers to go there instead of going by itself. Null when there is nothing to offer.
   */
  protected readonly newReplyAt = signal<'above' | 'below' | null>(null);

  /** The reply this panel last brought into view, so a later change to it is not a new arrival. */
  private handledReply = 0;

  /** The drafts the latest reply added or changed, as they are now, for the links under it. */
  protected readonly changedDrafts = computed<ChangedDraft[]>(() =>
    (this.conversation.lastReply()?.changes ?? []).flatMap((change) => {
      const draft = this.conversation.drafts().find((candidate) => candidate.id === change.id);
      return draft === undefined ? [] : [{ draft, kind: change.kind }];
    }),
  );

  constructor() {
    // A reply came: once it is on the page, bring it into view (or offer to), and note it in the
    // tab's title if the person is in another tab.
    effect(() => {
      const reply = this.conversation.lastReply();
      if (reply === null || reply.seq === this.handledReply) {
        return;
      }
      this.handledReply = reply.seq;
      untracked(() => {
        this.tabTitle.notify(NEW_REPLY_NOTE);
        afterNextRender(() => this.bringReplyIntoView(), { injector: this.injector });
      });
    });
  }

  /**
   * Notes where the page is as a message goes out, so the reply can tell whether the person
   * scrolled elsewhere while waiting, and drops an earlier reply's "New reply" button.
   */
  private beforeSending(): void {
    this.scroll.mark();
    this.newReplyAt.set(null);
  }

  /** Whether a message arrived with the latest reply, so it fades in. */
  protected isNew(index: number): boolean {
    const reply = this.conversation.lastReply();
    return reply !== null && index >= reply.firstNewMessage;
  }

  /**
   * Scrolls to the start of the newest reply, unless it and the questions under it are already in
   * full view. Someone who scrolled away while waiting (to read a draft, say) is left where they
   * are and offered a button instead: the page does not move under them.
   */
  private bringReplyIntoView(): void {
    const reply = this.latestReply();
    if (reply === null) {
      return;
    }
    const questions = this.questionsElement()?.nativeElement as HTMLElement | undefined;
    const allInView = [reply, questions].every(
      (element) => element === undefined || this.scroll.isFullyInView(element),
    );
    if (allInView) {
      return;
    }
    if (this.scroll.movedSinceMark()) {
      const where = this.scroll.whereIs(reply);
      this.newReplyAt.set(where === 'in-view' ? null : where);
    } else {
      this.scroll.reveal(reply);
    }
  }

  /** Goes to the newest reply from the "New reply" button. */
  protected showReply(): void {
    const reply = this.latestReply();
    if (reply !== null) {
      this.scroll.reveal(reply, { focus: true });
    }
    this.newReplyAt.set(null);
  }

  /** The "New reply" button goes once the person scrolls the reply into view by themselves. */
  protected onWindowScroll(): void {
    const reply = this.newReplyAt() === null ? null : this.latestReply();
    if (reply !== null && this.scroll.whereIs(reply) === 'in-view') {
      this.newReplyAt.set(null);
    }
  }

  /** Jumps to a draft the latest reply added or changed. */
  protected jumpToDraft(draftId: string): void {
    this.scroll.revealById(draftCardId(draftId));
  }

  private latestReply(): HTMLElement | null {
    return (this.messageElements().at(-1)?.nativeElement as HTMLElement | undefined) ?? null;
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
    this.beforeSending();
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
    this.beforeSending();
    await this.conversation.answer(answers);
  }

  /**
   * Sends the held message anyway. The conversation empties the box only for a message that came
   * from it: held answers came from the questions form, and the box may hold a half-typed message
   * of its own that was never sent.
   */
  protected async sendHeld(): Promise<void> {
    this.beforeSending();
    await this.conversation.sendHeld();
  }

  protected reset(): void {
    this.conversation.reset();
    this.confirmingReset.set(false);
  }
}
