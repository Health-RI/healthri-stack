import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AssetUrlPipe } from '../../core/asset-url.pipe';
import type { ServiceSummary } from '../../core/content.model';
import { Icon } from '../../shared/icon/icon';

@Component({
  selector: 'pt-service-card',
  imports: [RouterLink, AssetUrlPipe, Icon],
  templateUrl: './service-card.html',
  styleUrl: './service-card.scss',
})
export class ServiceCard {
  readonly service = input.required<ServiceSummary>();
}
