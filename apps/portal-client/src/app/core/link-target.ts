import type { Params } from '@angular/router';

/** Whether a content link leaves the portal: it names a scheme (`https:`, `mailto:`, …) or is
 * protocol-relative. Portal links are paths (`/services`) and are routed in-app. */
export function isExternalUrl(url: string): boolean {
  return /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(url);
}

/** Whether a link is a same-page or in-app anchor the router must not treat as a new page. */
export function isHashOnly(url: string): boolean {
  return url.startsWith('#');
}

export interface InternalUrl {
  readonly path: string;
  readonly queryParams: Params;
  readonly fragment: string | undefined;
}

/** A portal link split into what `routerLink` takes. A bare string would be read as one path
 * segment, turning `/services?f[0]=x` into `/services%3Ff…`. */
export function splitInternalUrl(url: string): InternalUrl {
  const parsed = new URL(url, 'http://portal.invalid');
  const queryParams: Params = {};
  for (const key of new Set(parsed.searchParams.keys())) {
    const values = parsed.searchParams.getAll(key);
    // `defineProperty` rather than assignment: a key like `__proto__` is a plain query name here.
    Object.defineProperty(queryParams, key, {
      value: values.length === 1 ? values[0] : values,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return {
    path: parsed.pathname,
    queryParams,
    fragment: parsed.hash === '' ? undefined : decodeURIComponent(parsed.hash.slice(1)),
  };
}
