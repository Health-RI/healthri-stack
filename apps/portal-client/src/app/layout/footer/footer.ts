import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AssetUrlPipe } from '../../core/asset-url.pipe';
import type { Site } from '../../core/content.model';
import { Icon } from '../../shared/icon/icon';
import { Link } from '../../shared/link/link';
import { RichText } from '../../shared/rich-text/rich-text';

/** The footer's copyright mark; the year is the current one, so it isn't content. */
const COPYRIGHT = '©';

@Component({
  selector: 'pt-footer',
  imports: [RouterLink, AssetUrlPipe, Icon, Link, RichText],
  templateUrl: './footer.html',
  styleUrl: './footer.scss',
})
export class Footer {
  readonly site = input.required<Site>();

  protected readonly copyright = `${COPYRIGHT} ${new Date().getFullYear()}`;
  protected readonly infoHtml = computed(() => this.site().footer.info_html);
}
