import { setupZonelessTestEnv } from 'jest-preset-angular/setup-env/zoneless';

setupZonelessTestEnv({
  errorOnUnknownElements: true,
  errorOnUnknownProperties: true,
});

// `environment.ts` (the production file, which the specs import) reads its settings from here, as
// the page does from `config.js`.
window.__FDP_CONFIG__ = {
  apiBaseUrl: 'https://api.fair-data-point.example.org',
  keycloak: {
    url: 'https://auth.example.org',
    realm: 'healthri',
    clientId: 'fair-data-point-client',
  },
};
