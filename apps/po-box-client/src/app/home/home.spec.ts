import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ConfigService } from '../core/config.service';
import { PageNavigation } from '../core/page-navigation';
import type { Product } from '../core/product.model';
import { Home } from './home';

const products: Product[] = [
  {
    id: 'cat',
    name: 'Catalogue',
    summary: 'The data catalogue.',
    kind: 'project',
    boards: ['CAT'],
  },
  {
    id: 'a',
    name: 'img2catalog',
    summary: 'Turns imaging data into catalog entries.',
    kind: 'product',
    boards: ['IMG'],
  },
];

describe('Home', () => {
  let http: HttpTestingController;
  let api: string;
  let go: jest.Mock;

  beforeEach(() => {
    go = jest.fn();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: PageNavigation, useValue: { go } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    api = TestBed.inject(ConfigService).apiBaseUrl;
  });

  afterEach(() => {
    http.verify();
  });

  const text = (fixture: ReturnType<typeof TestBed.createComponent<Home>>): string =>
    (fixture.nativeElement as HTMLElement).textContent;

  async function settle(fixture: ReturnType<typeof TestBed.createComponent<Home>>) {
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('lists the products for someone who is signed in', async () => {
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    http.expectOne(`${api}/api/me`).flush({ name: 'Olivia Owner', can_edit_products: false });
    await Promise.resolve();
    fixture.detectChanges();
    http.expectOne(`${api}/api/products`).flush(products);
    await settle(fixture);

    expect(text(fixture)).toContain('img2catalog');
    expect(text(fixture)).toContain('IMG board');
  });

  it('lists the projects and the repositories, each under its own heading, projects first', async () => {
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    http.expectOne(`${api}/api/me`).flush({ name: 'Olivia Owner', can_edit_products: false });
    await Promise.resolve();
    fixture.detectChanges();
    http.expectOne(`${api}/api/products`).flush(products);
    await settle(fixture);

    const root = fixture.nativeElement as HTMLElement;
    const sections = [...root.querySelectorAll('h2')].map((heading) => ({
      heading: heading.textContent,
      names: [...(heading.nextElementSibling?.querySelectorAll('strong') ?? [])].map(
        (name) => name.textContent,
      ),
    }));
    expect(sections).toEqual([
      { heading: 'Projects', names: ['Catalogue'] },
      { heading: 'Repositories', names: ['img2catalog'] },
    ]);
  });

  it('offers the edit screen to a person who may edit the products, and to nobody else', async () => {
    const editor = TestBed.createComponent(Home);
    editor.detectChanges();
    http.expectOne(`${api}/api/me`).flush({ name: 'Olivia Owner', can_edit_products: true });
    await Promise.resolve();
    editor.detectChanges();
    http.expectOne(`${api}/api/products`).flush(products);
    await settle(editor);

    const link = (editor.nativeElement as HTMLElement).querySelector('a[href="/catalog"]');
    expect(link?.textContent).toBe('Edit the projects and repositories');
  });

  it('does not offer the edit screen to a person who may not edit the products', async () => {
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    http.expectOne(`${api}/api/me`).flush({ name: 'Otto Other', can_edit_products: false });
    await Promise.resolve();
    fixture.detectChanges();
    http.expectOne(`${api}/api/products`).flush(products);
    await settle(fixture);

    expect((fixture.nativeElement as HTMLElement).querySelector('a[href="/catalog"]')).toBeNull();
  });

  it('says there is nothing to write tickets for yet when the list is empty, and who can change that', async () => {
    const other = TestBed.createComponent(Home);
    other.detectChanges();
    http.expectOne(`${api}/api/me`).flush({ name: 'Otto Other', can_edit_products: false });
    await Promise.resolve();
    other.detectChanges();
    http.expectOne(`${api}/api/products`).flush([]);
    await settle(other);

    expect(text(other)).toContain('There are no projects or repositories');
    expect(text(other)).toContain('Ask someone who may edit them');
    expect((other.nativeElement as HTMLElement).querySelector('a[href="/catalog"]')).toBeNull();
    expect((other.nativeElement as HTMLElement).querySelector('h2')).toBeNull();
  });

  it('sends a person who may edit the products to add the first one when the list is empty', async () => {
    const editor = TestBed.createComponent(Home);
    editor.detectChanges();
    http.expectOne(`${api}/api/me`).flush({ name: 'Olivia Owner', can_edit_products: true });
    await Promise.resolve();
    editor.detectChanges();
    http.expectOne(`${api}/api/products`).flush([]);
    await settle(editor);

    const links = [...(editor.nativeElement as HTMLElement).querySelectorAll('a[href="/catalog"]')];
    expect(links.map((link) => link.textContent)).toContain('Add the first one.');
    expect(text(editor)).not.toContain('Ask someone');
  });

  it('does not say the list is empty while it is still loading or when it could not be loaded', async () => {
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    http.expectOne(`${api}/api/me`).flush({ name: 'Olivia Owner', can_edit_products: false });
    await Promise.resolve();
    fixture.detectChanges();
    http
      .expectOne(`${api}/api/products`)
      .flush({ error: 'down' }, { status: 500, statusText: 'x' });
    await settle(fixture);

    expect(text(fixture)).toContain('Unable to load the projects and repositories.');
    expect(text(fixture)).not.toContain('There are no projects');
  });

  it('shows no heading for a kind the server lists none of', async () => {
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    http.expectOne(`${api}/api/me`).flush({ name: 'Olivia Owner', can_edit_products: false });
    await Promise.resolve();
    fixture.detectChanges();
    http.expectOne(`${api}/api/products`).flush(products.filter((p) => p.kind === 'product'));
    await settle(fixture);

    expect(text(fixture)).toContain('Repositories');
    expect(text(fixture)).not.toContain('Projects');
  });

  it('offers to sign in with Atlassian when nobody is, and never asks for the products', async () => {
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    http.expectOne(`${api}/api/me`).flush({ error: 'sign in' }, { status: 401, statusText: 'x' });
    await settle(fixture);

    expect(text(fixture)).toContain('Sign in with Atlassian');
    http.expectNone(`${api}/api/products`);

    const button = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find(
      (b) => b.textContent.includes('Sign in with Atlassian'),
    );
    button?.click();
    expect(go).toHaveBeenCalledWith(`${api}/oauth/atlassian/login?return_to=%2F`);
  });

  it('says so when the account cannot be loaded', async () => {
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    http.expectOne(`${api}/api/me`).flush('nope', { status: 500, statusText: 'Server Error' });
    await settle(fixture);

    expect(text(fixture)).toContain('Unable to load your account.');
  });
});
