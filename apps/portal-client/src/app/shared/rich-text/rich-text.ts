import {
  Component,
  ElementRef,
  ViewEncapsulation,
  afterRenderEffect,
  computed,
  inject,
  input,
} from '@angular/core';
import { Router } from '@angular/router';
import { AssetService } from '../../core/asset.service';
import { isExternalUrl, isHashOnly } from '../../core/link-target';
import { slugify } from '../../core/slugify';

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
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly html = input.required<string>();
  protected readonly resolved = computed(() => this.assets.resolveHtml(this.html()));

  constructor() {
    afterRenderEffect(() => {
      this.resolved();
      for (const heading of this.host.nativeElement.querySelectorAll('h2')) {
        heading.id = slugify(heading.textContent);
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
      isExternalUrl(href) ||
      isHashOnly(href)
    ) {
      return;
    }
    event.preventDefault();
    void this.router.navigateByUrl(href);
  }
}
