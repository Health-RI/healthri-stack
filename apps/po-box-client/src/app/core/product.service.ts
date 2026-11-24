import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { ConfigService } from './config.service';
import type { Product } from './product.model';

@Service()
export class ProductService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  /** The configured products, each with the Jira project its tickets go to. */
  list(): Observable<Product[]> {
    return this.http.get<Product[]>(`${this.config.apiBaseUrl}/api/products`);
  }
}
