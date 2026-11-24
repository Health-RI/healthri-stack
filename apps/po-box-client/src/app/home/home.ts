import { Component, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Banner } from '@health-ri/ui';
import { MeService } from '../core/me.service';
import { ProductService } from '../core/product.service';
import { isProductOwner } from '../core/roles';

@Component({
  selector: 'pob-home',
  imports: [Banner, RouterLink],
  templateUrl: './home.html',
  styleUrl: './home.scss',
})
export class Home {
  private readonly meService = inject(MeService);
  private readonly productService = inject(ProductService);

  protected readonly me = rxResource({ stream: () => this.meService.get() });

  /** `undefined` until we know who is signed in; then whether they hold the Product Owner role. */
  protected readonly productOwner = computed(() => {
    const me = this.me.error() ? undefined : this.me.value();
    return me ? isProductOwner(me) : undefined;
  });

  // Only asked once the person is known to be a Product Owner: the server would answer 403.
  protected readonly products = rxResource({
    params: () => (this.productOwner() ? {} : undefined),
    stream: () => this.productService.list(),
  });
}
