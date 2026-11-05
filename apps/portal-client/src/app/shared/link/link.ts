import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AssetService } from '../../core/asset.service';
import { isExternalUrl, splitInternalUrl } from '../../core/link-target';

export type LinkVariant = 'plain' | 'primary' | 'cta';

/** A content link: routed in-app when it is a portal path, a plain anchor when it leaves the
 * portal. Content never says which, so every link in it goes through here. */
@Component({
  selector: 'pt-link',
  imports: [RouterLink, NgTemplateOutlet],
  templateUrl: './link.html',
  styleUrl: './link.scss',
})
export class Link {
  private readonly assets = inject(AssetService);

  readonly url = input.required<string>();
  readonly variant = input<LinkVariant>('plain');
  /** Whether an external plain link gets the small "leaves the portal" mark; off for image links. */
  readonly externalIcon = input(true);

  /** The URL to follow: the content's own, or the asset route for an upload it links to. */
  protected readonly href = computed(() => this.assets.resolveUrl(this.url()));
  protected readonly external = computed(() => isExternalUrl(this.href()));
  protected readonly internal = computed(() => splitInternalUrl(this.url()));
  protected readonly classes = computed(() => {
    const variant = this.variant();
    return {
      link: true,
      'link--external': this.external(),
      'link--bare': !this.externalIcon(),
      btn: variant !== 'plain',
      'btn--primary': variant === 'primary',
      'btn--cta': variant === 'cta',
    };
  });
}
