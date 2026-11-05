import { Component, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ContentService } from '../../core/content.service';
import type { Language, Site } from '../../core/content.model';
import { StandardPage } from '../standard-page/standard-page';

/** What a path with no page behind it shows: the CMS's own "page not found" page, in the
 * visitor's language. */
@Component({
  selector: 'pt-not-found',
  imports: [StandardPage],
  templateUrl: './not-found.html',
})
export class NotFound {
  private readonly content = inject(ContentService);

  readonly lang = input.required<Language>();
  readonly site = input.required<Site>();

  protected readonly page = rxResource({
    params: () => this.lang(),
    stream: ({ params }) => this.content.notFound(params),
  });
}
