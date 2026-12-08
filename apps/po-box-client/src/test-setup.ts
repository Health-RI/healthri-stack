import { setupZonelessTestEnv } from 'jest-preset-angular/setup-env/zoneless';
import { RUNTIME_CONFIG } from './app/core/runtime-config';
import { testConfig } from './testing/test-config';

setupZonelessTestEnv({
  errorOnUnknownElements: true,
  errorOnUnknownProperties: true,
  // The settings `main.ts` loads from `config.json` in the real app.
  extraProviders: [{ provide: RUNTIME_CONFIG, useValue: testConfig }],
});

// jsdom has <dialog> but not its modal behaviour (`showModal`, `close`); this is just enough of
// it for components that open one.
if (typeof HTMLDialogElement.prototype.showModal !== 'function') {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement): void {
    this.setAttribute('open', '');
  };
}
if (typeof HTMLDialogElement.prototype.close !== 'function') {
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement): void {
    this.removeAttribute('open');
  };
}
