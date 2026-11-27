import { DatePipe } from '@angular/common';
import { MeService } from '../../core/me.service';
import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Button } from '@health-ri/ui';
import { of } from 'rxjs';
import { isNotFoundError } from '../../core/http-error';
import { ErrorState } from '../../shared/error-state/error-state';
import { PageTitleService } from '../../shared/page-title/page-title.service';
import { type Breadcrumb, Breadcrumbs } from '../../shared/breadcrumbs/breadcrumbs';
import { FlashMessage } from '../../shared/flash-message/flash-message';
import { shortTargetClassLabel } from '../../shared/target-class-pills/target-class-pills';
import { type Tab, Tabs } from '../../shared/tabs/tabs';
import { SchemaClassesService } from '../schema-classes.service';
import { SchemaPermissions } from '../schema-permissions';
import { SchemaService } from '../schema.service';

const SchemaTab = { classes: 'classes', shacl: 'shacl' } as const;
type SchemaTab = (typeof SchemaTab)[keyof typeof SchemaTab];

const isSchemaTab = (value: string): value is SchemaTab =>
  Object.values<string>(SchemaTab).includes(value);

/** Prefix of each tab's element id, so each panel can name the tab that labels it. */
const TAB_ID_PREFIX = 'schema-tab';

const TABS: readonly Tab[] = [
  { id: SchemaTab.classes, label: 'Classes' },
  { id: SchemaTab.shacl, label: 'SHACL' },
];

@Component({
  selector: 'fdp-schema-detail',
  imports: [RouterLink, DatePipe, Breadcrumbs, Button, ErrorState, FlashMessage, Tabs],
  templateUrl: './schema-detail.html',
  styleUrl: './schema-detail.scss',
})
export class SchemaDetail {
  /** Whether someone is signed in: creating, and keeping records in order, need an account. */
  protected readonly signedIn = inject(MeService).signedIn;

  // Bound from the `:id` route param via `withComponentInputBinding()` (see app.config.ts) —
  // no ActivatedRoute injection needed.
  readonly id = input.required<string>();

  protected readonly permissions = inject(SchemaPermissions);
  private readonly pageTitle = inject(PageTitleService);
  private readonly schemaService = inject(SchemaService);
  private readonly classesService = inject(SchemaClassesService);

  protected readonly SchemaTab = SchemaTab;
  protected readonly tabs = TABS;
  protected readonly tabIdPrefix = TAB_ID_PREFIX;
  protected readonly shortTargetClassLabel = shortTargetClassLabel;
  protected readonly activeTab = signal<SchemaTab>(SchemaTab.classes);

  protected readonly schema = rxResource({
    params: () => ({ id: this.id() }),
    stream: ({ params }) => this.schemaService.get(params.id),
  });

  /** The tab is named after the schema, once it has loaded. */
  private readonly namesTheTab = effect(() => {
    if (this.schema.hasValue()) {
      this.pageTitle.set(this.schema.value().label);
    }
  });

  /** The fields a resource of each class is asked for, including what the schema inherits. */
  private readonly effectiveShacl = rxResource({
    params: () => ({ id: this.id() }),
    stream: ({ params }) => this.schemaService.getEffectiveShaclDocument(params.id),
  });

  /**
   * Whether a draft is open, so the link to it says what it will do. Only asked for someone who may
   * change schemas, the only person the link is shown to.
   */
  private readonly draft = rxResource({
    params: () => (this.permissions.canChange() ? { id: this.id() } : undefined),
    stream: ({ params }) => this.schemaService.getDraftSummary(params.id),
  });

  protected readonly hasDraft = computed(
    () => this.draft.hasValue() && this.draft.value() !== null,
  );

  protected readonly notFound = computed(() => isNotFoundError(this.schema.error()));

  /**
   * The open draft of a schema that has no released version: the server has no schema to show
   * (nothing is published until it is released), but its curators have this draft, and "not found"
   * would tell them their work is gone.
   */
  protected readonly unreleasedDraft = computed(() =>
    this.notFound() && this.draft.hasValue() ? this.draft.value() : null,
  );

  protected readonly classes = computed(() => {
    const summary = this.schema.hasValue() ? this.schema.value() : undefined;
    if (summary === undefined || !this.effectiveShacl.hasValue()) {
      return undefined;
    }
    return this.classesService.describe(this.effectiveShacl.value(), summary.target_classes);
  });

  protected readonly classesFailed = computed(() => this.effectiveShacl.error() !== undefined);

  /** The schema's own SHACL document, only fetched once someone opens the tab for it. */
  protected readonly shaclDocument = rxResource({
    params: () => (this.activeTab() === SchemaTab.shacl ? { id: this.id() } : null),
    stream: ({ params }) =>
      params === null ? of(null) : this.schemaService.getShaclDocument(params.id),
  });

  protected readonly breadcrumbs = computed((): Breadcrumb[] => [
    { label: 'Schemas', link: ['/schemas'] },
    { label: (this.schema.hasValue() ? this.schema.value()?.label : undefined) ?? 'Schema' },
  ]);

  /** The classes whose field table is unfolded, by IRI. */
  protected readonly expanded = signal<ReadonlySet<string>>(new Set());

  protected isExpanded(iri: string): boolean {
    return this.expanded().has(iri);
  }

  protected toggleFields(iri: string): void {
    this.expanded.update((current) => {
      const next = new Set(current);
      if (!next.delete(iri)) {
        next.add(iri);
      }
      return next;
    });
  }

  protected onTabChange(id: string): void {
    if (isSchemaTab(id)) {
      this.activeTab.set(id);
    }
  }
}
