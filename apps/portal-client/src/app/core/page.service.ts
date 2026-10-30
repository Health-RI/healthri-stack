import { Service, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ContentService } from './content.service';
import { LocationService } from './location.service';

/** The page at the current location. Held once, at the root, because both the routed page and the
 * header (whose language switch links to the page's counterpart in the other language) need it. */
@Service()
export class PageService {
  private readonly content = inject(ContentService);
  private readonly location = inject(LocationService);

  readonly page = rxResource({
    params: () => ({ lang: this.location.language(), path: this.location.path() }),
    stream: ({ params }) => this.content.page(params.lang, params.path),
  });
}
