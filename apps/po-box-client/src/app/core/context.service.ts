import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Service, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ContextStatus } from './chat.model';
import { ConfigService } from './config.service';

/** How long to wait before asking the server again whether the product's text is ready. */
export const CONTEXT_POLL_MS = 2000;

/**
 * The longest to wait for the text before giving up the wait. The server always ends a build, well
 * or badly, so this is only a guard against waiting forever; a message sent after it still waits
 * for the text on the server.
 */
export const CONTEXT_GIVE_UP_MS = 5 * 60 * 1000;

/**
 * Gets a product's background text ready when a chat is opened.
 *
 * The server builds that text from the product's repository, and only when the repository has
 * changed since it last looked (at most once a day). While it does, the person must not start with
 * a message the assistant would answer from the old text, so `building` is true and the chat says
 * so. It is the server's answer that decides, not a timer here: a chat that finds the text current
 * never shows it. Someone who opens a chat while another person's build is running is told the same.
 */
@Service()
export class ContextService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  /** Whether the server is making the product's text, so the chat is waiting for it. */
  readonly building = signal(false);

  /** Which call to `ensureReady` is the latest; an older one that is still waiting stands down. */
  private latest = 0;

  /** Asks the server to check the product's repository and, if it changed, build the text now. */
  private ask(productId: string): Promise<ContextStatus> {
    return firstValueFrom(
      this.http.post<ContextStatus>(
        `${this.config.apiBaseUrl}/api/products/${encodeURIComponent(productId)}/context/prepare`,
        {},
      ),
    );
  }

  /**
   * Resolves when the product's text is ready to chat with. While it is being built `building` is
   * true and this asks again every `CONTEXT_POLL_MS`. A failed request ends the wait without
   * blocking the chat: the server makes a message wait for the text itself, so nothing is answered
   * from old text either way. A newer call, or `stop`, ends this wait without touching `building`.
   */
  async ensureReady(productId: string): Promise<void> {
    const call = ++this.latest;
    // Whatever an earlier product was waiting for says nothing about this one until it answers.
    this.building.set(false);
    const giveUpAt = Date.now() + CONTEXT_GIVE_UP_MS;
    try {
      do {
        const status = await this.ask(productId);
        if (call !== this.latest) {
          return;
        }
        if (status.state !== 'building' || Date.now() >= giveUpAt) {
          break;
        }
        this.building.set(true);
        await new Promise((resolve) => setTimeout(resolve, CONTEXT_POLL_MS));
      } while (call === this.latest);
    } catch (error) {
      // A failed request is not a reason to hold the chat: the message waits for the text on the
      // server. Anything else is a bug here and is not swallowed.
      if (!(error instanceof HttpErrorResponse)) {
        throw error;
      }
    } finally {
      // A newer chat has taken over the flag, and so owns it.
      if (call === this.latest) {
        this.building.set(false);
      }
    }
  }

  /** Ends any wait, as when the person leaves the product's page: nothing asks again after it. */
  stop(): void {
    this.latest++;
    this.building.set(false);
  }
}
