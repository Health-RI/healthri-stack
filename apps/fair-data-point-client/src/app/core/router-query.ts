import { type Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, type ParamMap, type Router } from '@angular/router';
import { filter, map, startWith } from 'rxjs';

/**
 * The current URL's query parameters, updated after every navigation. For a service whose state
 * lives in the URL, so a view survives a reload and can be shared as a link. Call it where a
 * `toSignal` may be called: a field initializer of an injectable.
 */
export function routerQuery(router: Router): Signal<ParamMap> {
  return toSignal(
    router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      startWith(null),
      map((): ParamMap => router.routerState.snapshot.root.queryParamMap),
    ),
    { requireSync: true },
  );
}
