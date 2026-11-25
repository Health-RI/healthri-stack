import { Component, computed, inject, input, signal } from '@angular/core';
import { Banner, Button, TextField } from '@health-ri/ui';
import { ConversationService, MAX_MESSAGE_CHARS } from '../../core/conversation.service';
import { describePersonalData } from '../../core/personal-data';
import type { Product } from '../../core/product.model';
import { DataNotice } from '../data-notice/data-notice';

/** The conversation: what was said, a box to say more, and the way to start over. */
@Component({
  selector: 'pob-chat-panel',
  imports: [Banner, Button, TextField, DataNotice],
  templateUrl: './chat-panel.html',
  styleUrl: './chat-panel.scss',
})
export class ChatPanel {
  protected readonly conversation = inject(ConversationService);

  readonly product = input.required<Product>();

  protected readonly text = signal('');
  protected readonly confirmingReset = signal(false);
  protected readonly maxChars = MAX_MESSAGE_CHARS;

  protected onInput(event: Event): void {
    this.text.set((event.target as HTMLTextAreaElement).value);
  }

  /** Enter sends; Shift+Enter makes a new line. */
  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void this.submit();
    }
  }

  protected async submit(): Promise<void> {
    if (await this.conversation.send(this.text())) {
      this.text.set('');
    }
  }

  /** The held message's flags in words, e.g. "an email address and a phone number". */
  protected readonly heldKinds = computed(() =>
    describePersonalData(this.conversation.held()?.kinds ?? []),
  );

  protected async sendHeld(): Promise<void> {
    if (await this.conversation.sendHeld()) {
      this.text.set('');
    }
  }

  protected reset(): void {
    this.conversation.reset();
    this.confirmingReset.set(false);
    this.text.set('');
  }
}
