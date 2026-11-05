import { Component, input } from '@angular/core';
import type { OptionalLink } from '../../core/content.model';
import { Link } from '../../shared/link/link';

@Component({
  selector: 'pt-breadcrumbs',
  imports: [Link],
  templateUrl: './breadcrumbs.html',
  styleUrl: './breadcrumbs.scss',
})
export class Breadcrumbs {
  readonly trail = input.required<readonly OptionalLink[]>();
  /** The visually hidden heading that names the landmark. */
  readonly label = input.required<string>();
}
