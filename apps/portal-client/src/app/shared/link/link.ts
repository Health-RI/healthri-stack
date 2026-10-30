import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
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
  readonly url = input.required<string>();
  readonly variant = input<LinkVariant>('plain');
  /** Whether an external plain link gets the small "leaves the portal" mark; off for image links. */
  readonly externalIcon = input(true);

  protected readonly external = computed(() => isExternalUrl(this.url()));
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
