import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Block } from '../../blocks/block/block';
import { AnchorMenuService } from '../../core/anchor-menu.service';
import { AssetUrlPipe } from '../../core/asset-url.pipe';
import type { Page, Site } from '../../core/content.model';
import { Link } from '../../shared/link/link';
import { PageHead } from '../../shared/page-head/page-head';

/** A service's page: its description beside a panel with the provider's logo and the service's
 * properties. */
@Component({
  selector: 'pt-service-page',
  imports: [RouterLink, PageHead, Block, Link, AssetUrlPipe],
  templateUrl: './service-page.html',
  styleUrl: './service-page.scss',
})
export class ServicePage {
  private readonly anchorMenu = inject(AnchorMenuService);

  readonly page = input.required<Page>();
  readonly site = input.required<Site>();

  protected readonly anchors = computed(() => {
    const items = this.anchorMenu.items(this.page().body);
    return items.length > 1 ? items : [];
  });
}
