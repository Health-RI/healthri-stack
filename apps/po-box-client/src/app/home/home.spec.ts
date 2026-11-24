import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ConfigService } from '../core/config.service';
import type { Me } from '../core/me.model';
import type { Product } from '../core/product.model';
import { isProductOwner } from '../core/roles';
import { Home } from './home';

const owner: Me = { sub: 's', preferred_username: 'po', email: null, roles: ['product-owner'] };
const visitor: Me = { sub: 't', preferred_username: 'someone', email: null, roles: ['admin'] };
const products: Product[] = [
  { id: 'a', name: 'img2catalog', project_key: 'IMPL', board_id: 41, ticket_types: ['task'] },
];

describe('isProductOwner', () => {
  it('is true only for the product-owner role', () => {
    expect(isProductOwner(owner)).toBe(true);
    expect(isProductOwner(visitor)).toBe(false);
    expect(isProductOwner({ ...owner, roles: [] })).toBe(false);
  });
});

describe('Home', () => {
  let http: HttpTestingController;
  let api: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    http = TestBed.inject(HttpTestingController);
    api = TestBed.inject(ConfigService).apiBaseUrl;
  });

  afterEach(() => {
    http.verify();
  });

  it('lists the products for a Product Owner', async () => {
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    http.expectOne(`${api}/api/me`).flush(owner);
    await Promise.resolve();
    fixture.detectChanges();
    http.expectOne(`${api}/api/products`).flush(products);
    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent;
    expect(text).toContain('img2catalog');
    expect(text).toContain('Jira project IMPL, board 41');
  });

  it('tells someone without the role, and never asks for the products', async () => {
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    http.expectOne(`${api}/api/me`).flush(visitor);
    await fixture.whenStable();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'PO Box is for Product Owners',
    );
    http.expectNone(`${api}/api/products`);
  });

  it('says so when the account cannot be loaded', async () => {
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    http.expectOne(`${api}/api/me`).flush('nope', { status: 500, statusText: 'Server Error' });
    await fixture.whenStable();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Unable to load your account.',
    );
  });
});
