import { Component, computed, input } from '@angular/core';

/** An SVG drawn in the current text colour. The shape is a CSS mask, so the file's own colours
 * don't matter and the icon follows `color` (hover states, light-on-dark surfaces) for free. */
@Component({
  selector: 'pt-icon',
  templateUrl: './icon.html',
  styleUrl: './icon.scss',
})
export class Icon {
  /** URL of the SVG. */
  readonly src = input.required<string>();

  protected readonly mask = computed(() => `url("${this.src()}")`);
}
