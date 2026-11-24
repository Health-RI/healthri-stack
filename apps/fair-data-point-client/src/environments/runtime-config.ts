/**
 * Settings that differ per deployment, read from `config.js`.
 *
 * `index.html` loads `config.js` before the app, and it sets `window.__FDP_CONFIG__`. The
 * container image writes that file when it starts, from environment variables, so one image
 * runs unchanged in every environment (see `docker/40-fdp-config.sh`). `public/config.js` holds
 * the values for running the production build locally (`pnpm nx serve-static`).
 */
export interface RuntimeConfig {
  readonly apiBaseUrl: string;
  readonly keycloak: {
    readonly url: string;
    readonly realm: string;
    readonly clientId: string;
  };
}

declare global {
  interface Window {
    __FDP_CONFIG__?: RuntimeConfig;
  }
}

/** The settings `config.js` provided; throws, rather than guessing, when it did not. */
export function readRuntimeConfig(): RuntimeConfig {
  const config = window.__FDP_CONFIG__;
  if (!config) {
    throw new Error(
      'config.js did not set window.__FDP_CONFIG__: the app has no settings to run with.',
    );
  }
  return config;
}
