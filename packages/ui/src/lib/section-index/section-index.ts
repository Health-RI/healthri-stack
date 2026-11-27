import { DOCUMENT } from '@angular/common';
import {
  Component,
  type ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  model,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { MaturityCategory } from '../maturity-meter/maturity-meter';

/** One section of the form, as the index lists it. */
export interface SectionIndexSection {
  /** The id of the section's element on the page; the link's target. */
  readonly id: string;
  readonly title: string;
  /** How many fields in the section are invalid: a red chip, and the title in red. */
  readonly invalid?: number;
  /** How many fields of each maturity category are still open (see `shownCategories`). */
  readonly open?: Partial<Readonly<Record<MaturityCategory, number>>>;
}

/**
 * `sidebar` is the sticky list beside the form. `dropdown` is a bar above the form, naming the
 * section in view, that opens the list. `auto` is the dropdown on a narrow screen and the sidebar
 * from the theme's wide breakpoint up.
 */
export type SectionIndexLayout = 'auto' | 'sidebar' | 'dropdown';

/** The words of the index; the app's to word. */
export interface SectionIndexLabels {
  /** The accessible name of the navigation landmark, e.g. "Form sections". */
  readonly navigation: string;
  /** Shown on the dropdown's button before the section in view, e.g. "Section". */
  readonly toggle: string;
  /** Read before a red chip's number, e.g. "Invalid fields:". */
  readonly invalid: string;
  /** Read before an open chip's number, per category, e.g. "Open mandatory fields:". */
  readonly open: Readonly<Record<MaturityCategory, string>>;
}

/** How long a clicked section keeps the highlight while the smooth scroll passes the others. */
const PENDING_TIMEOUT_MS = 1000;

/**
 * The part of the scroll root in which a section counts as "in view": its top 40%. The first
 * section (in the index's order) that reaches into it is the active one.
 */
const SPY_ROOT_MARGIN = '0px 0px -60% 0px';

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

/**
 * The anchor index of a long form; ported from fairdata-form's form index (`form-index.js`,
 * `form-index-chips.js`). Purely presentational: the consumer renders the sections (each an element
 * with the `id` given here), says how many invalid and open fields each holds, and keeps the URL
 * hash if it wants one, from `active`.
 *
 * - Scrollspy: an `IntersectionObserver` over the sections' elements (within `scrollRoot`, the
 *   viewport by default) marks the section in view and writes it to `active` (two-way, so
 *   `activeChange` fires). The link carries `aria-current="location"`, so it never rests on color.
 * - A click scrolls smoothly to the section (instantly with reduced motion) and highlights it at
 *   once; the sections the scroll passes on the way don't take the highlight. If the section's
 *   element has a `tabindex`, focus follows it.
 * - Chips: a red one before the title counting invalid fields (the title turns red too), and one
 *   per category in `shownCategories` after it counting open fields.
 * - Content projected into the index leads it (a `ui-maturity-meter`, as in fairdata-form).
 *
 * Sticky at `--section-index-top` (0 by default; set it below a sticky header). Sections land
 * below such a header when the consumer gives them `scroll-margin-block-start`.
 */
@Component({
  selector: 'ui-section-index',
  templateUrl: './section-index.html',
  styleUrl: './section-index.scss',
})
export class SectionIndex {
  readonly sections = input.required<readonly SectionIndexSection[]>();
  readonly labels = input.required<SectionIndexLabels>();
  readonly layout = input<SectionIndexLayout>('auto');
  /** The maturity categories whose open counts show, e.g. `MaturityMeter`'s `shown`. */
  readonly shownCategories = input<readonly MaturityCategory[]>([]);
  /** The element the sections scroll in (a drawer's body); `null` for the page itself. */
  readonly scrollRoot = input<HTMLElement | null>(null);
  /** The id of the section in view. */
  readonly active = model<string | null>(null);

  private readonly document = inject(DOCUMENT);
  protected readonly listId = `ui-section-index-${crypto.randomUUID()}`;
  /** Whether the dropdown is open; the sidebar ignores it. */
  protected readonly expanded = signal(false);
  private readonly toggleButton = viewChild<ElementRef<HTMLButtonElement>>('toggleButton');

  /** A clicked section, which keeps the highlight until its scroll ends. */
  private pending: { readonly id: string; readonly timer: ReturnType<typeof setTimeout> } | null =
    null;

  /** The sections' ids, changing only when a section comes or goes (not with every count). */
  private readonly sectionIds = computed(() => this.sections().map((section) => section.id), {
    equal: (a, b) => a.length === b.length && a.every((id, index) => id === b.at(index)),
  });

  protected readonly activeSection = computed(() =>
    this.sections().find((section) => section.id === this.active()),
  );

  protected readonly invalidTotal = computed(() =>
    this.sections().reduce((sum, section) => sum + (section.invalid ?? 0), 0),
  );

  constructor() {
    afterRenderEffect((onCleanup) => {
      const ids = this.sectionIds();
      const root = this.scrollRoot();
      const view = this.document.defaultView;
      if (!view || typeof view.IntersectionObserver !== 'function') {
        return;
      }
      const inView = new Set<string>();
      const observer = new view.IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              inView.add(entry.target.id);
            } else {
              inView.delete(entry.target.id);
            }
          }
          const first = ids.find((id) => inView.has(id));
          if (this.pending === null && first !== undefined && first !== untracked(this.active)) {
            this.active.set(first);
          }
        },
        { root, rootMargin: SPY_ROOT_MARGIN },
      );
      for (const id of ids) {
        const element = this.document.getElementById(id);
        if (element) {
          observer.observe(element);
        }
      }
      const scroller: EventTarget = root ?? this.document;
      const onScrollEnd = (): void => this.clearPending();
      scroller.addEventListener('scrollend', onScrollEnd);
      onCleanup(() => {
        observer.disconnect();
        scroller.removeEventListener('scrollend', onScrollEnd);
      });
    });
  }

  protected openCount(section: SectionIndexSection, category: MaturityCategory): number {
    // `category` is one of three typed literals from the consumer's own code, never user input.
    // eslint-disable-next-line security/detect-object-injection
    return section.open?.[category] ?? 0;
  }

  protected toggle(): void {
    this.expanded.update((expanded) => !expanded);
  }

  /** Escape closes the dropdown and puts focus back on its button. */
  protected onEscape(event: Event): void {
    if (this.expanded()) {
      // Consumed, so a Drawer around the index does not also close on the same key.
      event.preventDefault();
      this.expanded.set(false);
      this.toggleButton()?.nativeElement.focus();
    }
  }

  /** Focus that leaves the index (a click elsewhere, Tab past the list) closes the dropdown. */
  protected onFocusOut(event: FocusEvent): void {
    const nav = event.currentTarget as HTMLElement;
    const next = event.relatedTarget as Node | null;
    if (next === null || !nav.contains(next)) {
      this.expanded.set(false);
    }
  }

  protected go(event: MouseEvent, id: string): void {
    // A modified click opens the link elsewhere, as the user asked.
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      return;
    }
    this.expanded.set(false);
    const target = this.document.getElementById(id);
    if (!target) {
      return;
    }
    event.preventDefault();
    target.scrollIntoView({ behavior: this.reducedMotion() ? 'auto' : 'smooth', block: 'start' });
    if (target.hasAttribute('tabindex')) {
      target.focus({ preventScroll: true });
    }
    this.active.set(id);
    if (this.pending) {
      clearTimeout(this.pending.timer);
    }
    this.pending = { id, timer: setTimeout(() => this.clearPending(), PENDING_TIMEOUT_MS) };
  }

  private clearPending(): void {
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending = null;
    }
  }

  private reducedMotion(): boolean {
    const view = this.document.defaultView;
    return typeof view?.matchMedia === 'function' && view.matchMedia(REDUCED_MOTION).matches;
  }
}
