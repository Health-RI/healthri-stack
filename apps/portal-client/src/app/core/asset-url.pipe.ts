import { Pipe, type PipeTransform, inject } from '@angular/core';
import { AssetService } from './asset.service';

/** `{{ image.src | assetUrl }}` — the URL of an asset from the content's asset store. */
@Pipe({ name: 'assetUrl' })
export class AssetUrlPipe implements PipeTransform {
  private readonly assets = inject(AssetService);

  transform(path: string): string {
    return this.assets.url(path);
  }
}
