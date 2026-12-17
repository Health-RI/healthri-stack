import { setupZonelessTestEnv } from 'jest-preset-angular/setup-env/zoneless';
import { RUNTIME_CONFIG } from './app/core/runtime-config';
import { testConfig } from './testing/test-config';

setupZonelessTestEnv({
  errorOnUnknownElements: true,
  errorOnUnknownProperties: true,
  // The settings `main.ts` loads from `config.json` in the real app.
  extraProviders: [{ provide: RUNTIME_CONFIG, useValue: testConfig }],
});

// jsdom has <dialog> but not its modal behaviour (`showModal`, and `close` firing `close`); this is
// just enough of it for components that open one. Specs rely on it and do not patch it again.
if (typeof HTMLDialogElement.prototype.showModal !== 'function') {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement): void {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement): void {
    const wasOpen = this.hasAttribute('open');
    this.removeAttribute('open');
    // A browser fires `close` whenever an open dialog is closed, however it was.
    if (wasOpen) {
      this.dispatchEvent(new Event('close'));
    }
  };
}
