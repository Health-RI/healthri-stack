import { Component, computed, inject, input, signal } from '@angular/core';
import type { BlockOf } from '../../core/content.model';
import { VideoEmbedService } from '../../core/video-embed.service';

/** A video that is only requested from its host once the visitor asks for it: until then no
 * third-party content loads, which matters on a site with no consent banner of its own yet. */
@Component({
  selector: 'pt-video-block',
  templateUrl: './video-block.html',
  styleUrl: './video-block.scss',
})
export class VideoBlock {
  private readonly embeds = inject(VideoEmbedService);

  readonly block = input.required<BlockOf<'video'>>();
  protected readonly requested = signal(false);
  protected readonly embedUrl = computed(() =>
    this.embeds.trustedEmbedUrl(this.block().source_url),
  );
}
