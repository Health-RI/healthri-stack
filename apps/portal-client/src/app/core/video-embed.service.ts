import { Service, inject } from '@angular/core';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';

/** The video hosts the portal embeds, each with how to turn a page URL into its embed URL. */
const VideoHost = {
  vimeo: { hosts: ['vimeo.com', 'www.vimeo.com'], embed: 'https://player.vimeo.com/video/' },
  youtube: {
    hosts: ['youtube.com', 'www.youtube.com', 'youtu.be'],
    embed: 'https://www.youtube-nocookie.com/embed/',
  },
} as const;
/** Vimeo's "do not track" switch: no session cookies or analytics from the player. */
const VIMEO_DO_NOT_TRACK = 'dnt=1';

@Service()
export class VideoEmbedService {
  private readonly sanitizer = inject(DomSanitizer);

  /** The embed URL for a video's public page, or `null` for a host the portal doesn't embed. */
  embedUrl(sourceUrl: string): string | null {
    let url: URL;
    try {
      url = new URL(sourceUrl);
    } catch {
      return null;
    }
    if (VideoHost.vimeo.hosts.some((host) => host === url.hostname)) {
      const id = url.pathname.split('/').find((part) => /^\d+$/.test(part));
      return id ? `${VideoHost.vimeo.embed}${id}?${VIMEO_DO_NOT_TRACK}` : null;
    }
    if (VideoHost.youtube.hosts.some((host) => host === url.hostname)) {
      const id =
        url.hostname === 'youtu.be' ? url.pathname.slice(1) : (url.searchParams.get('v') ?? '');
      return /^[\w-]{6,}$/.test(id) ? `${VideoHost.youtube.embed}${id}` : null;
    }
    return null;
  }

  /** The embed URL as something an `<iframe src>` accepts. Only a URL `embedUrl` produced — one of
   * the two hosts above with a validated id — is ever trusted, never a URL from the content as is. */
  trustedEmbedUrl(sourceUrl: string): SafeResourceUrl | null {
    const url = this.embedUrl(sourceUrl);
    return url === null ? null : this.sanitizer.bypassSecurityTrustResourceUrl(url);
  }
}
