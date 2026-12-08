import { DatePipe } from '@angular/common';
import type { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Banner, Button } from '@health-ri/ui';
import { forkJoin, map, of } from 'rxjs';
import { isNotFoundError } from '../../core/http-error';
import { MeService } from '../../core/me.service';
import { SchemaService } from '../../schemas/schema.service';
import { SchemaPicker } from '../../shared/schema-picker/schema-picker';
import { type Breadcrumb, Breadcrumbs } from '../../shared/breadcrumbs/breadcrumbs';
import { ErrorState } from '../../shared/error-state/error-state';
import { FlashMessage } from '../../shared/flash-message/flash-message';
import { type Tab, Tabs } from '../../shared/tabs/tabs';
import { ResourceDisplayService } from '../resource-display.service';
import { PageTitleService } from '../../shared/page-title/page-title.service';
import { KeyFactsPanel } from '../key-facts/key-facts-panel';
import { OtherRecords } from '../other-records/other-records';
import { ResourceOverview } from '../resource-overview/resource-overview';
import { ResourceSchemaLink } from '../resource-schema-link/resource-schema-link';
import { ResourceViewService, type ViewSchema } from '../resource-view.service';
import type { ValidationReport } from '../validation-report.model';
import { ViolationTextService } from '../violation-text.service';
import { ResourceService } from '../resource.service';

// This client's own name for the privileged role — see AGENTS.md's "Authorization is generic
// RBAC" note: a role name is UI policy specific to this one check, defined next to it rather
// than centralized. Only gates whether the Edit link is *shown*; the server enforces the same
// rule for real via resources::authorize_edit regardless of what the client displays.
const ROLE_ADMIN = 'admin';

/** What the tab says for a record with no title of its own. */
const UNTITLED_RECORD = 'Untitled record';

const ResourceTab = { overview: 'overview', rdf: 'rdf', schemas: 'schemas' } as const;
type ResourceTab = (typeof ResourceTab)[keyof typeof ResourceTab];

const isResourceTab = (value: string): value is ResourceTab =>
  Object.values<string>(ResourceTab).includes(value);

/** Prefix of each tab's element id, so each panel can name the tab that labels it. */
const TAB_ID_PREFIX = 'resource-tab';

@Component({
  selector: 'fdp-resource-detail',
  imports: [
    RouterLink,
    DatePipe,
    Banner,
    Breadcrumbs,
    Button,
    ErrorState,
    FlashMessage,
    KeyFactsPanel,
    OtherRecords,
    ResourceOverview,
    ResourceSchemaLink,
    SchemaPicker,
    Tabs,
  ],
  templateUrl: './resource-detail.html',
  styleUrl: './resource-detail.scss',
})
export class ResourceDetail {
  private readonly pageTitle = inject(PageTitleService);

  // `schemaId` bound from the `:schemaId` route param when reached via a schema-scoped route,
  // only used to say where the page sits (a resource is addressed by its own id, not scoped by
  // which schema it belongs to — it may belong to several, or none).
  readonly schemaId = input<string>();
  readonly id = input.required<string>();

  private readonly resourceService = inject(ResourceService);
  private readonly meService = inject(MeService);
  private readonly schemaService = inject(SchemaService);
  private readonly viewService = inject(ResourceViewService);
  private readonly violationText = inject(ViolationTextService);
  protected readonly display = inject(ResourceDisplayService);

  protected readonly tabIdPrefix = TAB_ID_PREFIX;
  protected readonly ResourceTab = ResourceTab;
  protected readonly activeTab = signal<ResourceTab>(ResourceTab.overview);

  protected readonly resource = rxResource({
    params: () => ({ id: this.id() }),
    stream: ({ params }) => this.resourceService.get(params.id),
  });

  protected readonly rdfDocument = rxResource({
    params: () => ({ id: this.id() }),
    stream: ({ params }) => this.resourceService.getRdfDocument(params.id),
  });

  protected readonly me = rxResource({ stream: () => this.meService.get() });

  /** UX only, not a security boundary — see the `ROLE_ADMIN` comment above. */
  protected readonly canEdit = computed(() => {
    const currentUser = this.me.value();
    const currentResource = this.resource.value();
    if (!currentUser || !currentResource) {
      return false;
    }
    return currentResource.owned_by_me || currentUser.roles.includes(ROLE_ADMIN);
  });

  /** The schema the page was reached through, for its breadcrumb's name. */
  private readonly scopeSchema = rxResource({
    params: () => {
      const schemaId = this.schemaId();
      return schemaId === undefined ? null : { schemaId };
    },
    stream: ({ params }) => (params === null ? of(null) : this.schemaService.get(params.schemaId)),
  });

  protected readonly breadcrumbs = computed((): Breadcrumb[] => {
    const resource = this.resource.value();
    if (resource === undefined) {
      return [];
    }
    const title = this.display.title(resource);
    const schemaId = this.schemaId();
    if (schemaId !== undefined) {
      const label = this.scopeSchema.hasValue() ? this.scopeSchema.value()?.label : undefined;
      return [
        { label: 'Schemas', link: ['/schemas'] },
        { label: label ?? 'Schema', link: ['/schemas', schemaId] },
        { label: title },
      ];
    }
    const type = resource.types[0];
    return [
      { label: 'Catalogue', link: ['/resources'] },
      ...(type === undefined
        ? []
        : [{ label: this.display.typeLabel(type), link: ['/resources'], queryParams: { type } }]),
      { label: title },
    ];
  });

  /** The schema whose names and order the overview follows: the first one the resource conforms to. */
  private readonly viewSchema = rxResource({
    params: () => {
      const link = this.resource.value()?.schema_links[0];
      return link === undefined ? null : { schemaId: link.schema_id };
    },
    stream: ({ params }) =>
      params === null
        ? of(null)
        : forkJoin({
            summary: this.schemaService.get(params.schemaId),
            shacl: this.schemaService.getEffectiveShaclDocument(params.schemaId),
          }).pipe(
            map(({ summary, shacl }): ViewSchema => ({
              shacl,
              targetClasses: summary.target_classes,
            })),
          ),
  });

  /**
   * The overview's rows: `undefined` while the document (and the schema it is read against) is
   * still loading, `null` when it cannot be summarised. A schema that fails to load only costs
   * the schema's names, not the overview.
   */
  protected readonly view = computed(() => {
    const turtle = this.rdfDocument.hasValue() ? this.rdfDocument.value() : undefined;
    if (turtle === undefined || this.viewSchema.isLoading()) {
      return undefined;
    }
    const schema = this.viewSchema.hasValue() ? (this.viewSchema.value() ?? null) : null;
    return this.viewService.build(turtle, schema);
  });

  protected readonly tabs = computed((): Tab[] => [
    { id: ResourceTab.overview, label: 'Overview' },
    { id: ResourceTab.rdf, label: 'RDF' },
    {
      id: ResourceTab.schemas,
      label: `Schemas (${this.resource.value()?.schema_links.length ?? 0})`,
    },
  ]);

  protected onTabChange(id: string): void {
    if (isResourceTab(id)) {
      this.activeTab.set(id);
    }
  }

  /** The schemas this resource is already linked to: the picker shows them but will not offer them. */
  protected readonly linkedSchemaIds = computed(
    () => this.resource.value()?.schema_links.map((link) => link.schema_id) ?? [],
  );

  /** The tab is named after the record, once it has loaded. */
  private readonly namesTheTab = effect(() => {
    if (this.resource.hasValue()) {
      this.pageTitle.set(this.resource.value().title ?? UNTITLED_RECORD);
    }
  });

  protected readonly notFound = computed(() => isNotFoundError(this.resource.error()));

  protected readonly linkSchemaId = signal('');
  protected readonly linkError = signal<string | null>(null);
  /** Why the chosen schema does not fit, one plain sentence per problem. */
  protected readonly linkReasons = signal<readonly string[]>([]);
  protected readonly isLinking = signal(false);

  protected onLinkSchemaChange(schemaIds: string[]): void {
    this.linkSchemaId.set(schemaIds[0] ?? '');
    this.linkError.set(null);
    this.linkReasons.set([]);
  }

  /** Attempts to link this resource to the schema currently chosen in the "Add schema" list. */
  protected linkSchema(): void {
    const schemaId = this.linkSchemaId();
    if (!schemaId) {
      return;
    }
    this.isLinking.set(true);
    this.linkError.set(null);
    this.linkReasons.set([]);
    this.resourceService.linkSchema(this.id(), schemaId).subscribe({
      next: () => {
        this.isLinking.set(false);
        this.linkSchemaId.set('');
        this.resource.reload();
      },
      error: (error: HttpErrorResponse) => {
        this.isLinking.set(false);
        if (error.status === 422) {
          this.linkError.set(
            'This resource does not match that schema yet, so it was not linked. Fix the points below (edit the resource), then try again.',
          );
          this.linkReasons.set(this.reasonsFrom(error.error));
        } else {
          this.linkError.set('Unable to link that schema.');
        }
      },
    });
  }

  protected unlinkSchema(schemaId: string): void {
    this.resourceService.unlinkSchema(this.id(), schemaId).subscribe(() => this.resource.reload());
  }

  /** The plain-language problems in a validation report the server sent back, if it is one. */
  private reasonsFrom(body: unknown): string[] {
    const violations = (body as Partial<ValidationReport> | null)?.violations;
    if (!Array.isArray(violations)) {
      return [];
    }
    return violations.map((violation) =>
      this.violationText.describe(violation, this.violationText.fieldName(violation.result_path)),
    );
  }
}
