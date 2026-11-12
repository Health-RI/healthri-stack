import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

/** One step of the path to the current page; the last has no `link` because it is the page. */
export interface Breadcrumb {
  readonly label: string;
  readonly link?: readonly string[];
  readonly queryParams?: Record<string, string>;
}

/**
 * Where the current page sits: each earlier step links back to its screen, so a person always
 * has a way up that does not depend on what they visited before.
 */
@Component({
  selector: 'fdp-breadcrumbs',
  imports: [RouterLink],
  templateUrl: './breadcrumbs.html',
  styleUrl: './breadcrumbs.scss',
})
export class Breadcrumbs {
  readonly items = input.required<readonly Breadcrumb[]>();
}
