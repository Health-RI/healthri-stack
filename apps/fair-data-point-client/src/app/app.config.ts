import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { TitleStrategy, provideRouter, withComponentInputBinding } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  provideKeycloak,
  withAutoRefreshToken,
  AutoRefreshTokenService,
  UserActivityService,
  includeBearerTokenInterceptor,
  createInterceptorCondition,
  INCLUDE_BEARER_TOKEN_INTERCEPTOR_CONFIG,
  type IncludeBearerTokenCondition,
} from 'keycloak-angular';
import { appRoutes } from './app.routes';
import { RUNTIME_CONFIG, type RuntimeConfig } from './core/runtime-config';
import { sessionExpiredInterceptor } from './core/session-expired.interceptor';
import { PageTitleStrategy } from './shared/page-title/page-title.strategy';

/**
 * The app's providers, built from the settings `main.ts` loaded from `config.json`. This is the
 * one place that takes them as an argument: it wires Keycloak and the bearer-token interceptor
 * before the injector exists, so nothing here can go through DI. Everywhere else injects
 * `ConfigService`.
 */
export function buildAppConfig(config: RuntimeConfig): ApplicationConfig {
  const apiInterceptorCondition = createInterceptorCondition<IncludeBearerTokenCondition>({
    // eslint-disable-next-line security/detect-non-literal-regexp -- apiBaseUrl comes from the deployer's config.json, never from a user.
    urlPattern: new RegExp(`^${config.apiBaseUrl}(/.*)?$`),
  });

  return {
    providers: [
      { provide: RUNTIME_CONFIG, useValue: config },
      provideBrowserGlobalErrorListeners(),
      // withComponentInputBinding lets routed components declare route/query params as `input()`
      // signals (see SchemaDetail's `id`) instead of injecting ActivatedRoute and reading params
      // imperatively.
      provideRouter(appRoutes, withComponentInputBinding()),
      { provide: TitleStrategy, useClass: PageTitleStrategy },
      provideKeycloak({
        config: config.keycloak,
        initOptions: {
          onLoad: 'check-sso',
          silentCheckSsoRedirectUri: `${window.location.origin}/silent-check-sso.html`,
          pkceMethod: 'S256',
        },
        features: [withAutoRefreshToken({ onInactivityTimeout: 'none' })],
        providers: [AutoRefreshTokenService, UserActivityService],
      }),
      provideHttpClient(
        withInterceptors([includeBearerTokenInterceptor, sessionExpiredInterceptor]),
      ),
      {
        provide: INCLUDE_BEARER_TOKEN_INTERCEPTOR_CONFIG,
        useValue: [apiInterceptorCondition],
      },
    ],
  };
}
