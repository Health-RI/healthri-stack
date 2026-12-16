import { Component, HostListener, computed, inject, input, signal, viewChild } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { Banner } from '@health-ri/ui';
import { CatalogEditing, type SaveTarget } from '../../core/catalog-editing.service';
import {
  PRODUCT_KIND,
  PROJECT_KIND,
  type EntryForm,
  type FieldProblem,
  type StoredCatalogEntry,
} from '../../core/catalog.model';
import { CatalogService } from '../../core/catalog.service';
import type { MayHoldUnsavedChanges } from '../../core/unsaved-changes.guard';
import { CatalogForm } from '../catalog-form/catalog-form';
import { CatalogLeaveDialog } from '../catalog-leave-dialog/catalog-leave-dialog';

/** Where the person goes once the entry is saved, or when they cancel: the overview they came from. */
const CATALOG_PATH = '/catalog';

/**
 * Adds a project or repository (`/catalog/new?kind=…`) or changes one (`/catalog/:id/edit`). It
 * finds the entry, hands it to the form, saves what the form sends back, and shows what the server
 * refused beside the inputs it names. Leaving with something typed that is not saved is asked about
 * first, in the page (and, when the tab is closed or reloaded, by the browser).
 */
@Component({
  selector: 'pob-catalog-edit-page',
  imports: [Banner, RouterLink, CatalogForm, CatalogLeaveDialog],
  templateUrl: './catalog-edit-page.html',
})
export class CatalogEditPage implements MayHoldUnsavedChanges {
  private readonly editing = inject(CatalogEditing);
  private readonly catalog = inject(CatalogService);
  private readonly router = inject(Router);

  /** The id of the entry being changed; none when a new one is being added. */
  readonly id = input<string>();
  /** What kind of entry is being added (`project` or `product`). */
  readonly kind = input<string>();

  protected readonly isNew = computed(() => this.id() === undefined);

  // Only asked for when an existing entry is being changed.
  private readonly existing = rxResource({
    params: () => this.id(),
    stream: () => this.catalog.list(),
  });

  /** The entry being changed, as it was when this page read it; none while it loads or if absent. */
  private readonly stored = computed<StoredCatalogEntry | undefined>(() =>
    this.existing.hasValue()
      ? this.existing.value().find((candidate) => candidate.id === this.id())
      : undefined,
  );

  /** The form to start from; none while the entry loads or when there is no such entry. */
  protected readonly initial = computed<EntryForm | null>(() => {
    if (this.isNew()) {
      return this.editing.blank(this.kind() === PROJECT_KIND ? PROJECT_KIND : PRODUCT_KIND);
    }
    const entry = this.stored();
    return entry === undefined ? null : this.editing.formOf(entry);
  });

  protected readonly heading = computed(() => {
    if (!this.isNew()) {
      return `Edit ${this.initial()?.name ?? this.id() ?? ''}`;
    }
    return this.kind() === PROJECT_KIND ? 'Add a project' : 'Add a repository';
  });

  protected readonly loading = computed(() => !this.isNew() && this.existing.isLoading());
  protected readonly loadFailed = computed(
    () => !this.isNew() && this.existing.error() !== undefined,
  );

  protected readonly problems = signal<readonly FieldProblem[]>([]);
  protected readonly error = signal<string | null>(null);
  protected readonly saving = signal(false);

  protected readonly catalogPath = CATALOG_PATH;

  private readonly form = viewChild(CatalogForm);
  /** Set once the entry is saved, so the move to the overview that follows is not stopped. */
  private readonly saved = signal(false);
  /** Answers the question of the leave dialog while it is open; none when it is closed. */
  private readonly answer = signal<((mayLeave: boolean) => void) | null>(null);
  /** The question being asked, so a second navigation while it is open waits for the same answer. */
  private asked: Promise<boolean> | null = null;
  protected readonly asking = computed(() => this.answer() !== null);

  /** Whether something typed would be lost by leaving. */
  private readonly hasUnsavedChanges = computed(
    () => !this.saved() && (this.form()?.dirty() ?? false),
  );

  /** Called by the router before it leaves this page: at once when nothing is lost, else once asked. */
  canLeave(): boolean | Promise<boolean> {
    if (!this.hasUnsavedChanges()) {
      return true;
    }
    this.asked ??= new Promise<boolean>((resolve) => {
      this.answer.set(resolve);
    });
    return this.asked;
  }

  protected answerLeave(mayLeave: boolean): void {
    this.answer()?.(mayLeave);
    this.answer.set(null);
    this.asked = null;
  }

  /** Closing or reloading the tab: the browser asks, in its own words, when something is typed. */
  @HostListener('window:beforeunload', ['$event'])
  protected warnBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.hasUnsavedChanges()) {
      event.preventDefault();
    }
  }

  protected async save(form: EntryForm): Promise<void> {
    this.saving.set(true);
    this.problems.set([]);
    this.error.set(null);
    const outcome = await this.editing.save(this.target(), form);
    this.saving.set(false);
    if ('saved' in outcome) {
      this.saved.set(true);
      const moved = await this.router.navigateByUrl(CATALOG_PATH);
      if (!moved) {
        // Still here: the entry is saved, but what is typed from now on is not, so leaving asks.
        this.saved.set(false);
      }
    } else if ('problems' in outcome) {
      this.problems.set(outcome.problems);
    } else {
      this.error.set(outcome.error);
    }
  }

  /**
   * What the save replaces and which version of it this page read: the server refuses the change
   * if someone else has saved that entry since. None when a new entry is being added.
   */
  private target(): SaveTarget | null {
    const entry = this.stored();
    return entry === undefined ? null : { id: entry.id, revision: entry.revision };
  }

  protected async cancel(): Promise<void> {
    await this.router.navigateByUrl(CATALOG_PATH);
  }
}
