import { NgTemplateOutlet } from '@angular/common';
import {
  Component,
  Directive,
  type ElementRef,
  TemplateRef,
  afterRenderEffect,
  computed,
  contentChild,
  inject,
  input,
  output,
  viewChild,
  viewChildren,
} from '@angular/core';

/** What the item template gets for each value: the value itself, and its place in the list. */
export interface InlineSubformItemContext<T> {
  readonly $implicit: T;
  readonly index: number;
}

/**
 * Marks the `<ng-template>` that renders one value's fields. Bind the same items to it to type its
 * `let-` variables: `<ng-template [uiInlineSubformItem]="periods()" let-period let-i="index">`.
 */
@Directive({ selector: 'ng-template[uiInlineSubformItem]' })
export class InlineSubformItem<T> {
  /** Only there to type the template's context; the items themselves come from `InlineSubform`. */
  readonly uiInlineSubformItem = input<readonly T[] | ''>('');
  readonly template = inject<TemplateRef<InlineSubformItemContext<T>>>(TemplateRef);

  static ngTemplateContextGuard<T>(
    _directive: InlineSubformItem<T>,
    // Angular's template type-checker reads only this guard's signature, where the parameter is
    // what it narrows; there is nothing to do with it at runtime.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    context: unknown,
  ): context is InlineSubformItemContext<T> {
    return true;
  }
}

/** The words of the group's own buttons and headings; the app's to word, naming the value's type. */
export interface InlineSubformLabels {
  /** The heading of each value, e.g. "Period of time"; numbered when there are several. */
  readonly item: string;
  /** The button that adds a value, e.g. "Add period of time". */
  readonly add: string;
  /** Said on a value's remove button, e.g. "Remove period of time"; numbered like the heading. */
  readonly remove: string;
}

/** The controls in a new value that can take focus, in the order a user would meet them. */
const FOCUSABLE =
  'input:not([type="hidden"]):not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** A newly added value fades and slides in (none with reduced motion). */
const ENTER_CLASS = 'inline-subform__item--enter';

/**
 * A small value object without a record of its own (a period of time with its start and end, a
 * checksum with its algorithm and value), edited inline in the parent form; ported from
 * fairdata-form's inline sub-form (`inline_subform_section.html`, `inline-subform.js`,
 * `_inline-subform.scss`). A related record with an identity of its own is a `ReferenceField`
 * instead, edited in a drawer.
 *
 * Purely presentational: a `<fieldset>` with its legend, and per value a group with a heading, a
 * remove button and the fields the consumer's `uiInlineSubformItem` template renders. The values
 * are the consumer's (`items`, tracked by position unless `trackBy` says otherwise); `add` and `remove` (the index) ask to change
 * them. Whether another value may be added yet (fairdata-form waits until the last one is filled
 * in) is the consumer's `canAdd`.
 *
 * Single-valued (the default) it offers "add" only while empty. A value added through its button
 * fades in and its first field takes focus; after a removal focus goes to the add button, or to
 * the group, so it is never lost.
 */
@Component({
  selector: 'ui-inline-subform',
  imports: [NgTemplateOutlet],
  templateUrl: './inline-subform.html',
  styleUrl: './inline-subform.scss',
})
export class InlineSubform<T> {
  readonly legend = input.required<string>();
  readonly labels = input.required<InlineSubformLabels>();
  readonly items = input.required<readonly T[]>();
  readonly hint = input<string | null>(null);
  readonly error = input<string | null>(null);
  readonly required = input(false);
  readonly disabled = input(false);
  /** Whether the field takes several values. */
  readonly multiple = input(false);
  /** Whether another value may be added now; the add button shows disabled otherwise. */
  readonly canAdd = input(true);
  /**
   * What identifies a value across changes, as `@for`'s `track`. By position by default, so an
   * immutable update of one value (a new object) keeps its fields, and their focus, in place; give
   * an id when values can be reordered.
   */
  readonly trackBy = input<(index: number, item: T) => unknown>((index) => index);

  readonly add = output();
  readonly remove = output<number>();

  protected readonly itemTemplate = contentChild.required<InlineSubformItem<T>>(InlineSubformItem);
  private readonly group = viewChild.required<ElementRef<HTMLFieldSetElement>>('group');
  private readonly addButton = viewChild<ElementRef<HTMLButtonElement>>('addButton');
  private readonly instances = viewChildren<ElementRef<HTMLElement>>('instance');

  private readonly idPrefix = `ui-inline-subform-${crypto.randomUUID()}`;
  protected readonly hintId = `${this.idPrefix}-hint`;
  protected readonly errorId = `${this.idPrefix}-error`;

  /** What the user just asked for, with the number of values at that moment. */
  private requested: { readonly kind: 'add' | 'remove'; readonly count: number } | null = null;

  protected readonly showAdd = computed(
    () => !this.disabled() && (this.multiple() || this.items().length === 0),
  );

  protected readonly describedBy = computed(() => {
    const ids = [this.hint() ? this.hintId : null, this.error() ? this.errorId : null].filter(
      (id) => id !== null,
    );
    return ids.length > 0 ? ids.join(' ') : null;
  });

  constructor() {
    afterRenderEffect(() => {
      const instances = this.instances();
      const request = this.requested;
      if (request === null) {
        return;
      }
      if (request.kind === 'add' && instances.length > request.count) {
        this.requested = null;
        const added = instances[instances.length - 1].nativeElement;
        added.classList.add(ENTER_CLASS);
        added
          .querySelector('.inline-subform__body')
          ?.querySelector<HTMLElement>(FOCUSABLE)
          ?.focus();
      } else if (request.kind === 'remove' && instances.length < request.count) {
        this.requested = null;
        // A disabled add button (nothing more can be added) cannot take focus, so the group does.
        const add = this.addButton()?.nativeElement;
        (add !== undefined && !add.disabled ? add : this.group().nativeElement).focus();
      }
    });
  }

  protected titleId(index: number): string {
    return `${this.idPrefix}-item-${index}`;
  }

  /** The heading of a value: numbered only when the field holds several. */
  protected itemLabel(index: number): string {
    return this.multiple() && this.items().length > 1
      ? `${this.labels().item} ${index + 1}`
      : this.labels().item;
  }

  protected removeLabel(index: number): string {
    return this.multiple() && this.items().length > 1
      ? `${this.labels().remove} ${index + 1}`
      : this.labels().remove;
  }

  protected requestAdd(): void {
    this.requested = { kind: 'add', count: this.items().length };
    this.add.emit();
  }

  protected requestRemove(index: number): void {
    this.requested = { kind: 'remove', count: this.items().length };
    this.remove.emit(index);
  }

  protected onAnimationEnd(event: AnimationEvent): void {
    // Animations of the value's own fields bubble up here too; only the entrance ends the class.
    if (event.target === event.currentTarget) {
      (event.currentTarget as HTMLElement).classList.remove(ENTER_CLASS);
    }
  }
}
