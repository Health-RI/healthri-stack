import { Location } from '@angular/common';
import { Service, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, map } from 'rxjs';
import type { Language } from './content.model';

/** Each language's URL space: Dutch at the root, English under this prefix. It is how the
 * previous site laid out its URLs, which this portal keeps so existing links still work. */
export const LanguagePrefix: Record<Language, string> = {
  nl: '',
  en: '/en',
};

/** The portal path of a URL: no query, no fragment, no trailing slash (but `/` stays `/`). */
export function portalPath(url: string): string {
  const [path] = url.split(/[?#]/, 1);
  const trimmed = path.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

export function languageOfPath(path: string): Language {
  const english = LanguagePrefix.en;
  return path === english || path.startsWith(`${english}/`) ? 'en' : 'nl';
}

/** The front page of a language. */
export function homePath(lang: Language): string {
  // eslint-disable-next-line security/detect-object-injection -- `lang` is the closed `Language` union, never user input.
  return LanguagePrefix[lang] || '/';
}

/** Where the visitor is, as portal content sees it. The portal's pages are data, not routes, so
 * this — not the router's route tree — is what decides what to load. */
@Service()
export class LocationService {
  private readonly router = inject(Router);
  private readonly browserLocation = inject(Location);

  /** The current portal path. Starts from the browser's own location, so a deep link doesn't
   * briefly look like the front page before the first navigation finishes. */
  readonly path = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => portalPath(this.router.url)),
    ),
    { initialValue: portalPath(this.browserLocation.path()) },
  );

  readonly language = computed(() => languageOfPath(this.path()));
}
