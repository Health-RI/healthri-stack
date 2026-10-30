import { Service, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ContentService } from './content.service';
import { LocationService } from './location.service';

/** The header, footer and interface strings of the current language. */
@Service()
export class SiteService {
  private readonly content = inject(ContentService);
  private readonly location = inject(LocationService);

  readonly site = rxResource({
    params: () => this.location.language(),
    stream: ({ params }) => this.content.site(params),
  });
}
