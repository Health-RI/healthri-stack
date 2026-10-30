import { TestBed } from '@angular/core/testing';
import { AssetRoute, AssetService } from './asset.service';
import { ConfigService } from './config.service';

describe('AssetService', () => {
  let assets: AssetService;
  let base: string;

  beforeEach(() => {
    assets = TestBed.inject(AssetService);
    base = `${TestBed.inject(ConfigService).apiBaseUrl}/${AssetRoute.path}`;
  });

  it('builds an asset URL, encoding each path segment but keeping the slashes', () => {
    expect(assets.url('files/2025-02/MUMC logo (1).png')).toBe(
      `${base}/files/2025-02/MUMC%20logo%20(1).png`,
    );
  });

  it('points asset: references in rich text at the asset route without encoding them again', () => {
    const html = `<img src="${AssetRoute.marker}files/a%20b.png"><a href="${AssetRoute.marker}files/x.pdf">x</a><a href="/services">s</a>`;
    expect(assets.resolveHtml(html)).toBe(
      `<img src="${base}/files/a%20b.png"><a href="${base}/files/x.pdf">x</a><a href="/services">s</a>`,
    );
  });
});
