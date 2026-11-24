import { readRuntimeConfig } from './runtime-config';

// The production build takes its settings from `config.js` when the page loads, not from this
// file, so the same build serves every environment. Development builds replace this file with
// `environment.development.ts`.
const config = readRuntimeConfig();

export const environment = {
  production: true,
  apiBaseUrl: config.apiBaseUrl,
  keycloak: config.keycloak,
};
