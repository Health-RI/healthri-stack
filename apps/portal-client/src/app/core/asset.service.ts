import { Service, inject } from '@angular/core';
import { ConfigService } from './config.service';

/** How the content's assets are addressed: the server route they are served under, and the
 * marker that stands for it inside rich-text HTML (`src="asset:files/…"`). Both are part of the
 * protocol with `portal-server` (see its `model.rs`), not configuration. */
export const AssetRoute = {
  path: 'assets',
  marker: 'asset:',
} as const;

@Service()
export class AssetService {
  private readonly config = inject(ConfigService);

  /** The URL of an asset from the content's asset store, e.g. an `Image.src`. */
  url(path: string): string {
    const encoded = path.split('/').map(encodeURIComponent).join('/');
    return `${this.config.apiBaseUrl}/${AssetRoute.path}/${encoded}`;
  }

  /** A link target from the content: an `asset:` reference (an upload linked from a card or a
   * list, say a PDF) becomes the asset's URL; anything else is returned as it is. */
  resolveUrl(url: string): string {
    return url.startsWith(AssetRoute.marker)
      ? `${this.config.apiBaseUrl}/${AssetRoute.path}/${url.slice(AssetRoute.marker.length)}`
      : url;
  }

  /** Points every `asset:` reference in a rich-text fragment at the asset route. Those references
   * keep the URL encoding they had when the content was extracted, so they are not encoded again. */
  resolveHtml(html: string): string {
    return html.replaceAll(
      `="${AssetRoute.marker}`,
      `="${this.config.apiBaseUrl}/${AssetRoute.path}/`,
    );
  }
}
