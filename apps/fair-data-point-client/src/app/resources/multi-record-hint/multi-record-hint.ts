import { Component, computed, inject, input } from '@angular/core';
import { rxResource, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { Button } from '@health-ri/ui';
import { debounceTime, of } from 'rxjs';
import {
  CREATE_MODE_PARAM,
  CreateMode,
  IMPORT_HANDOVER_STATE,
} from '../resource-create/create-mode';
import { ResourceImportService, SEVERAL_RECORDS } from '../resource-import/resource-import.service';

/** How long to wait after the last keystroke before asking the server how many records there are. */
const COUNT_DEBOUNCE_MS = 600;

/**
 * Says so when the Turtle being written is several records, which a single resource would keep as
 * one, and offers to review them as an import with the text already loaded. It asks the server how
 * many records there are (`ResourceImportService.recordCount`) and shows nothing for one record,
 * for text that is not Turtle yet, or for text it has not yet counted.
 */
@Component({
  selector: 'fdp-multi-record-hint',
  imports: [Button],
  templateUrl: './multi-record-hint.html',
})
export class MultiRecordHint {
  private readonly service = inject(ResourceImportService);
  private readonly router = inject(Router);

  /** The Turtle being written. */
  readonly turtle = input.required<string>();

  private readonly settled = toSignal(
    toObservable(this.turtle).pipe(debounceTime(COUNT_DEBOUNCE_MS)),
    { initialValue: '' },
  );

  private readonly counted = rxResource({
    params: () => {
      const turtle = this.settled();
      return turtle.trim() === '' ? null : { turtle };
    },
    stream: ({ params }) => (params === null ? of(null) : this.service.recordCount(params.turtle)),
  });

  /** How many records the settled text holds when that is several, otherwise `null`. */
  protected readonly several = computed(() => {
    const count = this.counted.hasValue() ? this.counted.value() : null;
    return count !== null && count !== undefined && count >= SEVERAL_RECORDS ? count : null;
  });

  protected async review(): Promise<void> {
    await this.service.startFromText(this.settled());
    await this.router.navigate(['/resources/create'], {
      queryParams: { [CREATE_MODE_PARAM]: CreateMode.import },
      state: { [IMPORT_HANDOVER_STATE]: true },
    });
  }
}
