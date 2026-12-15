import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BoardsPipe } from '../../core/boards.pipe';
import type { Product } from '../../core/product.model';

/** One project or repository in the menu: a link to its chat, what it is, and where its tickets go in Jira. */
@Component({
  selector: 'pob-product-link',
  imports: [RouterLink, BoardsPipe],
  templateUrl: './product-link.html',
  styleUrl: './product-link.scss',
})
export class ProductLink {
  readonly product = input.required<Product>();
}
