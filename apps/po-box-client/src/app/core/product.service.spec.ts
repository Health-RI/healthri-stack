import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ConfigService } from './config.service';
import type { Product } from './product.model';
import { ProductService } from './product.service';

describe('ProductService', () => {
  let http: HttpTestingController;
  let service: ProductService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(ProductService);
  });

  afterEach(() => {
    http.verify();
  });

  it('asks the API for the configured products', () => {
    const products: Product[] = [
      {
        id: 'a',
        name: 'A',
        summary: 's',
        kind: 'product',
        boards: ['IMPL'],
      },
    ];
    let received: Product[] | undefined;

    service.list().subscribe((list) => {
      received = list;
    });
    const request = http.expectOne(`${TestBed.inject(ConfigService).apiBaseUrl}/api/products`);
    expect(request.request.method).toBe('GET');
    request.flush(products);

    expect(received).toEqual(products);
  });

  it('groups projects apart from products, each in the order the server gave', () => {
    const listed: Product[] = [
      {
        id: 'cat',
        name: 'Catalogue',
        summary: 's',
        kind: 'project',
        boards: ['CAT'],
      },
      {
        id: 'img',
        name: 'img2catalog',
        summary: 's',
        kind: 'product',
        boards: ['IMG'],
      },
      {
        id: 'box',
        name: 'PO Box',
        summary: 's',
        kind: 'project',
        boards: ['IMPL'],
      },
      {
        id: 'sem',
        name: 'SeMPyRO',
        summary: 's',
        kind: 'product',
        boards: ['IMPL'],
      },
    ];

    const { projects, products } = service.group(listed);

    expect(projects.map((p) => p.id)).toEqual(['cat', 'box']);
    expect(products.map((p) => p.id)).toEqual(['img', 'sem']);
  });

  it('has no group when the server lists none of that kind', () => {
    expect(service.group([])).toEqual({ projects: [], products: [] });
  });
});
