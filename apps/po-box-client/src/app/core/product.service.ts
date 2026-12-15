import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { ConfigService } from './config.service';
import type { Product } from './product.model';

/** What the menu shows: the projects (several repositories each) apart from the products (one). */
export interface ProductGroups<T extends { kind: Product['kind'] } = Product> {
  projects: T[];
  products: T[];
}

@Service()
export class ProductService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  /** The configured products, each with the Jira project its tickets go to. */
  list(): Observable<Product[]> {
    return this.http.get<Product[]>(`${this.config.apiBaseUrl}/api/products`);
  }

  /**
   * Splits the list into the two kinds the menu shows under their own headings. Each keeps the
   * server's order, so the file's order is the menu's.
   */
  group<T extends { kind: Product['kind'] }>(products: readonly T[]): ProductGroups<T> {
    return {
      projects: products.filter((product) => product.kind === 'project'),
      products: products.filter((product) => product.kind === 'product'),
    };
  }
}
