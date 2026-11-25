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
      { id: 'a', name: 'A', project_key: 'IMPL', board_id: 41, ticket_types: ['task', 'bug'] },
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
});
