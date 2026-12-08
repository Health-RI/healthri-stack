import type { RuntimeConfig } from '../app/core/runtime-config';

/** The settings every spec runs with, provided to each test by `test-setup.ts`. */
export const testConfig: RuntimeConfig = {
  apiBaseUrl: 'https://api.fair-data-point.example.org',
  keycloak: {
    url: 'https://auth.example.org',
    realm: 'healthri',
    clientId: 'fair-data-point-client',
  },
};
