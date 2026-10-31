import {
  Component,
  ElementRef,
  ViewEncapsulation,
  afterRenderEffect,
  computed,
  inject,
  input,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { AssetService } from '../../core/asset.service';
import { isExternalUrl, isHashOnly } from '../../core/link-target';
import { slugify } from '../../core/slugify';

/** The class prefix that carries an element's former `id` through Angular's sanitizer (which
 * drops `id`), written by `scripts/crawl-healthdata.mjs`. */
export const AnchorClassPrefix = 'anchor-';

/** Editorial HTML from the content: pointed at the asset route, rendered through Angular's
 * sanitizer, its in-portal links routed in-app and its headings given anchor ids. */
@Component({
  selector: 'pt-rich-text',
  templateUrl: './rich-text.html',
  styleUrl: './rich-text.scss',
  encapsulation: ViewEncapsulation.None,
  host: { '(click)': 'followInternalLink($event)' },
})
export class RichText {
  private readonly assets = inject(AssetService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly html = input.required<string>();
  protected readonly resolved = computed(() => this.assets.resolveHtml(this.html()));

  constructor() {
    afterRenderEffect(() => {
      this.resolved();
      const root = this.host.nativeElement;
      for (const element of root.querySelectorAll(`[class*="${AnchorClassPrefix}"]`)) {
        const anchor = [...element.classList].find((name) => name.startsWith(AnchorClassPrefix));
        if (anchor) {
          element.id = anchor.slice(AnchorClassPrefix.length);
        }
      }
      for (const heading of root.querySelectorAll('h2')) {
        if (heading.id === '') {
          heading.id = slugify(heading.textContent);
        }
      }
    });
  }

  protected followInternalLink(event: MouseEvent): void {
    const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
    const href = anchor?.getAttribute('href');
    if (
      !href ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      anchor?.getAttribute('target') ||
      isExternalUrl(href)
    ) {
      return;
    }
    event.preventDefault();
    if (isHashOnly(href)) {
      // A bare `#x` would resolve against the document's `<base href="/">` and leave the page.
      void this.router.navigate([], {
        relativeTo: this.route,
        fragment: decodeURIComponent(href.slice(1)),
        queryParamsHandling: 'preserve',
      });
    } else {
      void this.router.navigateByUrl(href);
    }
  }
}
