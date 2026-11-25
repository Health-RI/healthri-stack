import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { appRoutes } from './app.routes';
import { apiInterceptor } from './core/api.interceptor';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // The route's `:id` reaches the page as an `id` input.
    provideRouter(appRoutes, withComponentInputBinding()),
    // Signing in is signing in to Atlassian, through the server: the browser only holds the
    // session cookie the server sets, which `apiInterceptor` sends with every call to it.
    provideHttpClient(withInterceptors([apiInterceptor])),
  ],
};
