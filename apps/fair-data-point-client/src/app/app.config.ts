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
// This file is the one other exception (besides `ConfigService`) allowed to import
// `environment` directly: it wires Angular's providers before the injector exists, so nothing
// here can go through DI. Everywhere else should inject `ConfigService` instead.
import { environment } from '../environments/environment';
import { appRoutes } from './app.routes';
import { sessionExpiredInterceptor } from './core/session-expired.interceptor';
import { PageTitleStrategy } from './shared/page-title/page-title.strategy';

const apiInterceptorCondition = createInterceptorCondition<IncludeBearerTokenCondition>({
  // eslint-disable-next-line security/detect-non-literal-regexp -- apiBaseUrl is a build-time constant, never user input.
  urlPattern: new RegExp(`^${environment.apiBaseUrl}(/.*)?$`),
});

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // withComponentInputBinding lets routed components declare route/query params as `input()`
    // signals (see SchemaDetail's `id`) instead of injecting ActivatedRoute and reading params
    // imperatively.
    provideRouter(appRoutes, withComponentInputBinding()),
    { provide: TitleStrategy, useClass: PageTitleStrategy },
    provideKeycloak({
      config: environment.keycloak,
      initOptions: {
        onLoad: 'check-sso',
        silentCheckSsoRedirectUri: `${window.location.origin}/silent-check-sso.html`,
        pkceMethod: 'S256',
      },
      features: [withAutoRefreshToken({ onInactivityTimeout: 'none' })],
      providers: [AutoRefreshTokenService, UserActivityService],
    }),
    provideHttpClient(withInterceptors([includeBearerTokenInterceptor, sessionExpiredInterceptor])),
    {
      provide: INCLUDE_BEARER_TOKEN_INTERCEPTOR_CONFIG,
      useValue: [apiInterceptorCondition],
    },
  ],
};
