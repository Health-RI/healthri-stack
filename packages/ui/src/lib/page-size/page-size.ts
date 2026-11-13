import { Component, input, output } from '@angular/core';
import { Select } from '../select/select';

let nextId = 0;

/**
 * A labelled choice of how many items a page holds. Purely presentational: it renders the `sizes`
 * it is given with `size` selected and emits `sizeChange`; keeping the choice (and returning to
 * the first page when it changes) is the consumer's. The label is beside the `<select>`, never
 * wrapped around it, so the control's accessible name is just the label and not every option.
 */
@Component({
  selector: 'ui-page-size',
  imports: [Select],
  templateUrl: './page-size.html',
  styleUrl: './page-size.scss',
})
export class PageSize {
  /** What the control is called, e.g. "Per page". */
  readonly label = input.required<string>();
  readonly sizes = input.required<readonly number[]>();
  readonly size = input.required<number>();

  readonly sizeChange = output<number>();

  protected readonly id = `ui-page-size-${String(nextId++)}`;

  protected onChange(event: Event): void {
    this.sizeChange.emit(Number((event.target as HTMLSelectElement).value));
  }
}
