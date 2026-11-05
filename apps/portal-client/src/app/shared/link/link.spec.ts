import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AssetRoute } from '../../core/asset.service';
import { Link } from './link';

function render(url: string, externalIcon = true) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(Link);
  fixture.componentRef.setInput('url', url);
  fixture.componentRef.setInput('externalIcon', externalIcon);
  fixture.detectChanges();
  return fixture.nativeElement.querySelector('a') as HTMLAnchorElement;
}

describe('Link', () => {
  it('routes a portal link in-app, keeping its query and fragment', () => {
    const anchor = render('/services?f%5B0%5D=roles%3A58#top');
    expect(anchor.getAttribute('href')).toBe('/services?f%5B0%5D=roles:58#top');
    expect(anchor.classList).not.toContain('link--external');
  });

  it('makes a plain anchor of an external URL, marked as leaving the portal', () => {
    const anchor = render('https://example.org/x');
    expect(anchor.getAttribute('href')).toBe('https://example.org/x');
    expect(anchor.classList).toContain('link--external');
    expect(anchor.getAttribute('rel')).toBe('noopener');
  });

  it('leaves the external mark off an image link', () => {
    expect(render('https://example.org', false).classList).toContain('link--bare');
  });

  it('points an asset: link at the asset route as a download, not an in-app route', () => {
    const anchor = render(`${AssetRoute.marker}files/a%20b.pdf`);
    expect(anchor.getAttribute('href')).toMatch(/\/assets\/files\/a%20b\.pdf$/);
    expect(anchor.classList).toContain('link--external');
  });
});
