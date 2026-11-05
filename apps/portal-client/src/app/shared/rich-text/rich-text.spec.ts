import { provideLocationMocks } from '@angular/common/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { AnchorClassPrefix, RichText } from './rich-text';

async function render(html: string) {
  TestBed.configureTestingModule({
    providers: [provideRouter([{ path: '**', children: [] }]), provideLocationMocks()],
  });
  const fixture = TestBed.createComponent(RichText);
  fixture.componentRef.setInput('html', html);
  await fixture.whenStable();
  return { fixture, host: fixture.nativeElement as HTMLElement };
}

describe('RichText', () => {
  it('turns the anchor class the crawl leaves behind back into an id', async () => {
    const { host } = await render(
      `<p class="x ${AnchorClassPrefix}chapter_1">a</p><a class="${AnchorClassPrefix}RIBW_2">b</a>`,
    );
    expect(host.querySelector('p')?.id).toBe('chapter_1');
    expect(host.querySelector('a')?.id).toBe('RIBW_2');
  });

  it('gives h2 headings an id from their text unless they already have one', async () => {
    const { host } = await render(
      `<h2>Aan de slag</h2><h2 class="${AnchorClassPrefix}custom">Over</h2>`,
    );
    const [first, second] = [...host.querySelectorAll('h2')];
    expect(first.id).toBe('aan-de-slag');
    expect(second.id).toBe('custom');
  });

  it('points asset: references at the asset route', async () => {
    const { host } = await render('<img src="asset:files/a%20b.png" alt="x">');
    expect(host.querySelector('img')?.getAttribute('src')).toMatch(/\/assets\/files\/a%20b\.png$/);
  });

  it('routes a portal link in-app instead of reloading', async () => {
    const { host } = await render('<a href="/services?page=1">s</a>');
    const router = TestBed.inject(Router);
    const navigate = jest.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    host.querySelector('a')?.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(navigate).toHaveBeenCalledWith('/services?page=1');
  });

  it('turns an in-page link into a fragment navigation instead of leaving through the base href', async () => {
    const { host } = await render('<a href="#chapter_2">c</a>');
    const router = TestBed.inject(Router);
    const navigate = jest.spyOn(router, 'navigate').mockResolvedValue(true);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    host.querySelector('a')?.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(navigate).toHaveBeenCalledWith(
      [],
      expect.objectContaining({ fragment: 'chapter_2', queryParamsHandling: 'preserve' }),
    );
  });

  it('leaves external links and modified clicks to the browser', async () => {
    const { host } = await render('<a href="https://example.org">e</a><a href="/x">x</a>');
    const [external, internal] = [...host.querySelectorAll('a')];
    const outside = new MouseEvent('click', { bubbles: true, cancelable: true });
    external.dispatchEvent(outside);
    const modified = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
    internal.dispatchEvent(modified);
    expect(outside.defaultPrevented).toBe(false);
    expect(modified.defaultPrevented).toBe(false);
  });
});
