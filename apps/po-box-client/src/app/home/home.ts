import { Component, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Banner, Button } from '@health-ri/ui';
import { ProductService } from '../core/product.service';
import { SessionService } from '../core/session.service';
import { ProductLink } from './product-link/product-link';

@Component({
  selector: 'pob-home',
  imports: [Banner, Button, RouterLink, ProductLink],
  templateUrl: './home.html',
  styleUrl: './home.scss',
})
export class Home {
  private readonly productService = inject(ProductService);
  protected readonly session = inject(SessionService);

  // Only asked once someone is signed in: the server would answer 401.
  protected readonly products = rxResource({
    params: () => (this.session.signedIn() ? {} : undefined),
    stream: () => this.productService.list(),
  });

  /** The list split into the projects and the repositories (products), each under its own heading. */
  protected readonly groups = computed(() =>
    this.productService.group(this.products.hasValue() ? this.products.value() : []),
  );

  /** Loaded, and there is nothing to write tickets for yet: a new environment starts like this. */
  protected readonly empty = computed(
    () => this.products.hasValue() && this.products.value().length === 0,
  );

  protected login(): void {
    this.session.login('/');
  }
}
