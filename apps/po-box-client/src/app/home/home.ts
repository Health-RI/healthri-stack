import { Component } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Banner, Button } from '@health-ri/ui';
import { ProductService } from '../core/product.service';
import { SessionService } from '../core/session.service';

@Component({
  selector: 'pob-home',
  imports: [Banner, Button, RouterLink],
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

  protected login(): void {
    this.session.login('/');
  }
}
