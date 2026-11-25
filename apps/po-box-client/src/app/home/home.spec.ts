import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ConfigService } from '../core/config.service';
import { PageNavigation } from '../core/page-navigation';
import type { Product } from '../core/product.model';
import { Home } from './home';

const products: Product[] = [
  { id: 'a', name: 'img2catalog', project_key: 'IMPL', board_id: 41, ticket_types: ['task'] },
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
    http.expectOne(`${api}/api/me`).flush({ name: 'Olivia Owner' });
    await Promise.resolve();
    fixture.detectChanges();
    http.expectOne(`${api}/api/products`).flush(products);
    await settle(fixture);

    expect(text(fixture)).toContain('img2catalog');
    expect(text(fixture)).toContain('Jira project IMPL, board 41');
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
