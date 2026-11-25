import type { RuntimeConfig } from '../app/core/runtime-config';

/** The settings every spec runs with, provided to each test by `test-setup.ts`. */
export const testConfig: RuntimeConfig = {
  apiBaseUrl: 'https://api.po-box.example.org',
};
