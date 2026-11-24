import { InjectionToken } from '@angular/core';

/**
 * Settings that differ per deployment. They are read from `config.json`, served next to the app,
 * before the app starts: the build holds none of them, so one image runs in every environment. The
 * deployer supplies the file (the container image documents where); `public/config.json` holds the
 * values for running on this machine.
 */
export interface RuntimeConfig {
  /** The API's origin, without a trailing slash: the app appends paths such as `/api/resources`. */
  readonly apiBaseUrl: string;
  readonly keycloak: {
    readonly url: string;
    readonly realm: string;
    readonly clientId: string;
  };
}

export const RUNTIME_CONFIG = new InjectionToken<RuntimeConfig>('RUNTIME_CONFIG');

export const RUNTIME_CONFIG_PATH = 'config.json';

/** Fetches and checks `config.json`; throws, rather than guessing, when it is missing or wrong. */
export async function loadRuntimeConfig(): Promise<RuntimeConfig> {
  const response = await fetch(new URL(RUNTIME_CONFIG_PATH, document.baseURI));
  if (!response.ok) {
    throw new Error(`${RUNTIME_CONFIG_PATH} could not be loaded (HTTP ${response.status}).`);
  }
  return parseRuntimeConfig(await response.json());
}

export function parseRuntimeConfig(value: unknown): RuntimeConfig {
  const { apiBaseUrl, keycloak } = (value ?? {}) as Partial<RuntimeConfig>;
  const { url, realm, clientId } = keycloak ?? {};
  for (const [name, setting] of Object.entries({
    apiBaseUrl,
    'keycloak.url': url,
    'keycloak.realm': realm,
    'keycloak.clientId': clientId,
  })) {
    if (typeof setting !== 'string' || setting === '') {
      throw new Error(`${RUNTIME_CONFIG_PATH} must set ${name} to a non-empty string.`);
    }
  }
  if (apiBaseUrl?.endsWith('/')) {
    throw new Error(`${RUNTIME_CONFIG_PATH}: apiBaseUrl must not end with a slash.`);
  }
  return value as RuntimeConfig;
}
