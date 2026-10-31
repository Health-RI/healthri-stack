import { Component, input } from '@angular/core';
import { Block } from '../../blocks/block/block';
import { AssetUrlPipe } from '../../core/asset-url.pipe';
import type { Page } from '../../core/content.model';
import { isExternalUrl } from '../../core/link-target';
import { Icon } from '../../shared/icon/icon';
import { Link } from '../../shared/link/link';
import { RichText } from '../../shared/rich-text/rich-text';

@Component({
  selector: 'pt-landing-page',
  imports: [Block, Icon, Link, RichText, AssetUrlPipe],
  templateUrl: './landing-page.html',
  styleUrl: './landing-page.scss',
})
export class LandingPage {
  readonly page = input.required<Page>();

  protected readonly isExternal = isExternalUrl;
}
