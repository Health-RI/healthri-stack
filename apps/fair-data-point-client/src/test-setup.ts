import { setupZonelessTestEnv } from 'jest-preset-angular/setup-env/zoneless';
import { RUNTIME_CONFIG } from './app/core/runtime-config';
import { testConfig } from './testing/test-config';

setupZonelessTestEnv({
  errorOnUnknownElements: true,
  errorOnUnknownProperties: true,
  // The settings `main.ts` loads from `config.json` in the real app.
  extraProviders: [{ provide: RUNTIME_CONFIG, useValue: testConfig }],
});
