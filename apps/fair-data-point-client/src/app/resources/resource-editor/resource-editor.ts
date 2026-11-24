import type { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  type ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
  viewChild,
  viewChildren,
} from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import type { NestedEntry, NestedShape, NestedValues, PropertyValues } from '@health-ri/shacl-form';
import {
  countMissingRequired,
  describeTargetClasses,
  detectResourceType,
  filledRecords,
  groupShapes,
  nestedLabels,
  nestedValuesFromRdf,
  parseNestedShapes,
  parsePropertyShapes,
  targetClassesOf,
  valuesFromRdf,
  valuesToRdf,
} from '@health-ri/shacl-form';
import { Banner, Button, Select, TextField } from '@health-ri/ui';
import { of } from 'rxjs';
import { conflictMessage } from '../../core/http-error';
import { SchemaService } from '../../schemas/schema.service';
import { SchemaPicker } from '../../shared/schema-picker/schema-picker';
import { type Breadcrumb, Breadcrumbs } from '../../shared/breadcrumbs/breadcrumbs';
import { ErrorState } from '../../shared/error-state/error-state';
import { FlashMessageService } from '../../shared/flash-message/flash-message.service';
import { ResourceDisplayService } from '../resource-display.service';
import { NestedField } from '../nested-field/nested-field';
import { PropertyField } from '../property-field/property-field';
import { ViolationTextService } from '../violation-text.service';
import { ResourceSubjectService } from './resource-subject.service';
import { ResourceService } from '../resource.service';
import type { SchemaLink } from '../resource.model';
import {
  type ResourceViolation,
  type ValidationReport,
  isSchemaValidationResults,
  combinedReport,
  linksDroppedBy,
} from '../validation-report.model';

/** What a nested record without a name of its own is called in the form. */
const LINKED_RECORD_LABEL = 'Linked record';

/** How many resource types are offered up front; the rest sit behind "supporting types". */
const MAIN_TYPE_COUNT = 6;

/** The two steps of making a resource: choosing what it is, then describing it. */
const EditorStep = { chooseType: 'choose-type', fill: 'fill' } as const;
type EditorStep = (typeof EditorStep)[keyof typeof EditorStep];

@Component({
  selector: 'fdp-resource-editor',
  imports: [
    Banner,
    Breadcrumbs,
    Button,
    ErrorState,
    NestedField,
    NgTemplateOutlet,
    PropertyField,
    RouterLink,
    SchemaPicker,
    Select,
    TextField,
  ],
  templateUrl: './resource-editor.html',
  styleUrl: './resource-editor.scss',
})
export class ResourceEditor {
  // Present when reached via a schema-scoped create route (preselects that schema's form);
  // absent on the top-level create/edit routes, in which case the resource has no schema at
  // all (create) or the editor falls back to one of its already-linked schemas (edit, below).
  readonly schemaId = input<string>();
  // Absent on the 'create' route, present on the 'edit' route (withComponentInputBinding only
  // sets an input when the matched route actually has that param) - this is what tells the two
  // modes apart, not a separate flag.
  readonly id = input<string>();
  // From a `?type=<class IRI>` link (a schema's own "Create" for one of its classes): skips the
  // step of choosing what to describe, as that has already been chosen.
  readonly type = input<string>();

  protected readonly display = inject(ResourceDisplayService);
  protected readonly EditorStep = EditorStep;

  private readonly resourceService = inject(ResourceService);
  private readonly schemaService = inject(SchemaService);
  private readonly router = inject(Router);
  private readonly violationText = inject(ViolationTextService);
  private readonly flash = inject(FlashMessageService);
  private readonly subjects = inject(ResourceSubjectService);
  private readonly injector = inject(Injector);

  protected readonly isEditMode = computed(() => this.id() !== undefined);

  protected readonly existingResourceSummary = rxResource({
    params: () => {
      const id = this.id();
      return id === undefined ? null : { id };
    },
    stream: ({ params }) => (params === null ? of(null) : this.resourceService.get(params.id)),
  });

  /**
   * The schema a new resource's form is built from: the route's own `schemaId` (schema-scoped
   * create) until one is picked. A `linkedSignal`, so the picker can replace it. An edit is built
   * from the schemas the record is linked to instead (`formSource`).
   */
  protected readonly selectedSchemaId = linkedSignal<string | undefined>(() => this.schemaId());

  /** The chosen schema as the picker takes it: none, or the one. */
  protected readonly selectedSchemaIds = computed(() => {
    const schemaId = this.selectedSchemaId();
    return schemaId === undefined ? [] : [schemaId];
  });

  /** The schemas, each at the version it is linked to, that the edited record carries. */
  protected readonly editLinks = computed(() =>
    this.isEditMode() ? (this.existingResourceSummary.value()?.schema_links ?? []) : [],
  );

  /** What the check's result speaks of: one schema, or every one an edit is checked against. */
  protected readonly schemaNoun = computed(() =>
    this.editLinks().length > 1 ? 'every schema it is checked against' : 'the schema',
  );

  protected readonly editLinkNames = computed(() =>
    this.editLinks()
      .map((link) => `${link.label} v${link.version}`)
      .join(', '),
  );

  /**
   * Where the form's shapes come from. An edit of a record linked to schemas is built from all of
   * them together, each at its linked version (`ResourceService.getEffectiveShacl`): the form then
   * asks for what every profile the record meets requires, and saving, which re-checks each of
   * them, keeps every link. Otherwise from the chosen schema's latest version. `null` until the
   * edited record is loaded, so the form is fetched once, from the right place.
   */
  private readonly formSource = computed(
    (): { kind: 'record'; id: string } | { kind: 'schema'; schemaId: string } | null => {
      const id = this.id();
      if (id !== undefined) {
        if (!this.existingResourceSummary.value()) {
          return null;
        }
        if (this.editLinks().length > 0) {
          return { kind: 'record', id };
        }
      }
      const schemaId = this.selectedSchemaId();
      return schemaId === undefined ? null : { kind: 'schema', schemaId };
    },
  );

  // Only its `target_classes` are read. A record's merged shapes have no one schema summary: their
  // classes are read from the shapes themselves (`targetClassOptions`).
  protected readonly schemaSummary = rxResource({
    params: () => {
      const source = this.formSource();
      return source?.kind === 'schema' ? source : null;
    },
    stream: ({ params }) => (params === null ? of(null) : this.schemaService.get(params.schemaId)),
  });

  protected readonly shaclDocument = rxResource({
    params: () => this.formSource(),
    stream: ({ params }) => {
      if (params === null) {
        return of(null);
      }
      return params.kind === 'record'
        ? this.resourceService.getEffectiveShacl(params.id)
        : this.schemaService.getEffectiveShaclDocument(params.schemaId);
    },
  });

  protected readonly existingResourceTurtle = rxResource({
    params: () => {
      const id = this.id();
      return id === undefined ? null : { id };
    },
    stream: ({ params }) =>
      params === null ? of(null) : this.resourceService.getRdfDocument(params.id),
  });

  /**
   * Which of this schema's `target_classes` actually have property shapes of their own - a
   * vendored vocabulary schema like DCAT-AP declares dozens (Dataset, Distribution, Catalog,
   * Agent, ...), several of which are pure taxonomy placeholders with no `sh:property` at all,
   * so those aren't offered as a resource type to build a form for.
   */
  protected readonly targetClassOptions = computed(() => {
    const shacl = this.shaclDocument.value();
    if (shacl === undefined || shacl === null) {
      return [];
    }
    const targetClasses =
      this.formSource()?.kind === 'record'
        ? targetClassesOf(shacl)
        : this.schemaSummary.value()?.target_classes;
    return targetClasses === undefined ? [] : describeTargetClasses(shacl, targetClasses);
  });

  /** Each candidate's name, kept apart from the others' where two would read the same. */
  protected readonly typeLabels = computed(() =>
    this.display.typeLabelsAmong(this.candidateTargetClasses()),
  );

  protected readonly candidateTargetClasses = computed(() =>
    this.targetClassOptions().map((option) => option.targetClass),
  );

  /** The few richest classes, offered up front. */
  protected readonly mainTypeOptions = computed(() =>
    this.targetClassOptions().slice(0, MAIN_TYPE_COUNT),
  );

  /** The classes beyond those, for the schema's small helper types. */
  protected readonly supportingTypeOptions = computed(() =>
    this.targetClassOptions().slice(MAIN_TYPE_COUNT),
  );

  /**
   * Which candidate to default the "Resource type" picker to: in edit mode, whichever candidate
   * the resource's own `rdf:type` already matches (so the form actually prefills instead of
   * silently starting blank against the wrong type), otherwise the first candidate.
   */
  private readonly defaultTargetClass = computed(() => {
    const candidates = this.candidateTargetClasses();
    if (candidates.length === 0) {
      return null;
    }
    const turtle = this.existingResourceTurtle.value();
    const detected = turtle ? detectResourceType(turtle, candidates) : null;
    return detected ?? candidates[0];
  });

  /**
   * The class creating starts from without being asked: the one a `?type=` link named, if this
   * schema has a form for it, or the only class there is (nothing to choose between).
   */
  private readonly startingTargetClass = computed(() => {
    const candidates = this.candidateTargetClasses();
    const requested = this.type();
    if (requested !== undefined && candidates.includes(requested)) {
      return requested;
    }
    return candidates.length === 1 ? (candidates[0] ?? null) : null;
  });

  // Editing starts from the class the resource already is; creating starts from the one above,
  // or none (the user chooses). A `linkedSignal`, not a plain `computed`, so a choice made on the
  // page can replace the starting point.
  protected readonly targetClass = linkedSignal<string | null>(() =>
    this.isEditMode() ? this.defaultTargetClass() : this.startingTargetClass(),
  );

  protected readonly step = computed((): EditorStep => {
    const choosing =
      !this.isEditMode() &&
      this.candidateTargetClasses().length > 0 &&
      this.targetClass() === null &&
      !this.useRawTurtle();
    return choosing ? EditorStep.chooseType : EditorStep.fill;
  });

  protected readonly propertyShapes = computed(() => {
    const shacl = this.shaclDocument.value();
    const targetClass = this.targetClass();
    return shacl === undefined || shacl === null || targetClass === null
      ? undefined
      : parsePropertyShapes(shacl, [targetClass]);
  });

  protected readonly groups = computed(() => groupShapes(this.propertyShapes() ?? []));

  /**
   * The properties whose value is a record with fields of its own (a publisher, a contact
   * point), and the shape of that record: the form renders these as nested records, not as one
   * text field. See `parseNestedShapes`.
   */
  protected readonly nestedShapes = computed((): ReadonlyMap<string, NestedShape> => {
    const shacl = this.shaclDocument.value();
    const shapes = this.propertyShapes();
    return shacl === undefined || shacl === null || shapes === undefined
      ? new Map()
      : parseNestedShapes(shacl, shapes);
  });

  /** The properties entered as plain fields: every one without a record shape. */
  private readonly flatShapes = computed(() =>
    (this.propertyShapes() ?? []).filter((shape) => !this.nestedShapes().has(shape.path)),
  );

  // Prefilled below, once `values` exists.
  // Minted once per component instance, not inside a computed - a new resource's identity must
  // stay stable across re-renders, not get re-minted every time a dependency happens to change.
  private readonly newSubjectIri = this.subjects.assign();

  /** The persistent identifier typed for a new record, as typed; read by `pidEntry`. Optional. */
  protected readonly pidInput = signal('');

  /** What `pidInput` means: an identifier to register the record under, nothing, or a mistake to fix. */
  protected readonly pidEntry = computed(() => this.subjects.readPid(this.pidInput()));

  /**
   * Whether the form offers a persistent identifier: only when creating a record of a type that can have
   * one. An existing record keeps the identity it was created with, so editing never asks.
   */
  protected readonly showPidField = computed(
    () => !this.isEditMode() && this.subjects.acceptsPid(this.targetClass()),
  );

  /**
   * The IRI the document is about when it is saved: the identifier when one was entered, else the one
   * assigned at the start. Not part of `prefill`, which resets the form whenever it changes.
   */
  private readonly newRecordSubject = computed(() =>
    this.showPidField()
      ? this.subjects.subjectIri(this.pidEntry(), this.newSubjectIri)
      : this.newSubjectIri,
  );

  protected readonly prefill = computed(() => {
    const shapes = this.propertyShapes();
    const targetClass = this.targetClass();
    if (shapes === undefined || targetClass === null) {
      return undefined;
    }
    if (!this.isEditMode()) {
      return { subject: this.newSubjectIri, values: {} as PropertyValues };
    }
    const turtle = this.existingResourceTurtle.value();
    if (turtle === undefined || turtle === null) {
      return undefined;
    }
    // `undefined` (no form) rather than a freshly minted subject when the resource has no node of
    // this class: saving that would replace the stored document with a different identity
    // holding only what the form knows about.
    return valuesFromRdf(turtle, targetClass, this.flatShapes()) ?? undefined;
  });

  // Prefills once from the loaded resource (or starts empty in create mode), then stays writable
  // for the user's own edits - same `linkedSignal` pattern as the previous plain-textarea version.
  protected readonly values = linkedSignal<PropertyValues>(() => this.prefill()?.values ?? {});

  /** The nested records, read from the stored resource when editing; edited in place after. */
  protected readonly nestedValues = linkedSignal<NestedValues>(() => {
    const prefill = this.prefill();
    const turtle = this.existingResourceTurtle.value();
    if (!this.isEditMode() || prefill === undefined || !turtle) {
      return {};
    }
    return nestedValuesFromRdf(turtle, prefill.subject, this.nestedShapes());
  });

  /**
   * The nested records (publisher, contact point) the stored resource already holds, by property:
   * the form cannot edit them but saving keeps them, so they show as filled rather than empty.
   */
  protected readonly linkedRecords = computed(() => {
    const turtle = this.existingResourceTurtle.value();
    const shapes = this.propertyShapes();
    if (!this.isEditMode() || turtle === undefined || turtle === null || shapes === undefined) {
      return {};
    }
    return nestedLabels(turtle, this.flatShapes(), this.targetClass(), LINKED_RECORD_LABEL);
  });

  /** How many required fields are still empty, live as the form is filled in. */
  protected readonly missingRequiredCount = computed(() =>
    countMissingRequired(this.propertyShapes() ?? [], this.values(), {
      ...this.linkedRecords(),
      ...filledRecords(this.nestedValues()),
    }),
  );

  protected readonly breadcrumbs = computed((): Breadcrumb[] => {
    const existing = this.existingResourceSummary.value();
    if (this.isEditMode()) {
      return [
        { label: 'Catalogue', link: ['/resources'] },
        {
          label: existing ? this.display.title(existing) : 'Resource',
          link: ['/resources', this.id() ?? ''],
        },
        { label: 'Edit' },
      ];
    }
    const targetClass = this.targetClass();
    return [
      { label: 'Catalogue', link: ['/resources'] },
      ...(targetClass === null
        ? [{ label: 'New resource' }]
        : [{ label: 'New resource' }, { label: this.display.typeLabel(targetClass) }]),
    ];
  });

  /** Where "Cancel" goes: back to the record being edited, or to where the new one would be listed. */
  protected readonly cancelLink = computed((): string[] => {
    const id = this.id();
    return id === undefined ? ['/resources'] : ['/resources', id];
  });

  protected readonly useRawTurtle = signal(false);
  // Starts from the stored document when editing, so a resource that has no usable form (no
  // linked schema, or no node of the chosen type) opens showing its content rather than an
  // empty box that saving would replace it with.
  protected readonly rawTurtleText = linkedSignal<string>(
    () => this.existingResourceTurtle.value() ?? '',
  );

  /**
   * No schema selected, or a schema whose shapes have no usable target class at all (no
   * `sh:property` anywhere), means there's no shape to generate a form from - raw Turtle is all
   * there is.
   */
  protected readonly formAvailable = computed(
    () =>
      this.formSource() !== null &&
      this.candidateTargetClasses().length > 0 &&
      (!this.isEditMode() || this.prefill() !== undefined),
  );

  // The `<form>` wrapping every field - see its own template comment for why this exists
  // (native constraint validation, e.g. the "uri" widget's `type="url"`, only ever runs via a
  // form's `reportValidity()`, and there's no other convenient way to check every field's
  // constraint at once). A *string* template-variable locator - unlike a component/directive
  // locator - always resolves to an `ElementRef`, never the native element directly, regardless
  // of the type parameter given.
  // The banner saying whether the resource matches, which takes focus once a check or a failed
  // save has something to say, so a keyboard or screen-reader user is told instead of left on the
  // button they pressed.
  private readonly summary = viewChild<ElementRef<HTMLElement>>('summary');

  private focusSummary(): void {
    afterNextRender(() => this.summary()?.nativeElement.focus(), { injector: this.injector });
  }

  private readonly resourceForm = viewChild<ElementRef<HTMLFormElement>>('resourceForm');

  // Every currently rendered `PropertyField`, for `jumpToViolation` to find the one matching a
  // clicked error-sidebar entry - a live signal query, not a one-off lookup, since which fields
  // exist changes whenever `propertyShapes()` does.
  protected readonly propertyFields = viewChildren(PropertyField);
  protected readonly nestedFields = viewChildren(NestedField);

  protected readonly isSubmitting = signal(false);
  protected readonly isValidating = signal(false);
  protected readonly validationReport = signal<ValidationReport | null>(null);
  protected readonly submitError = signal<string | null>(null);
  // Set once a submit is rejected for non-conformance without `force` - offers a "save anyway"
  // action rather than silently making that the only path forward.
  protected readonly canOverride = signal(false);
  /**
   * When editing: the schema links saving anyway would remove, named on the page before the
   * person chooses to, since the server only keeps a link while the record matches it.
   */
  protected readonly droppedLinks = signal<SchemaLink[]>([]);
  protected readonly droppedLinkNames = computed(() =>
    this.droppedLinks()
      .map((link) => `${link.label} v${link.version}`)
      .join(', '),
  );

  /**
   * The current report's problems as sentences a person can act on, in the order the form lists
   * its fields (so the list reads top to bottom like the form), those about no field last.
   */
  protected readonly issues = computed((): ResourceViolation[] => {
    const shapes = this.propertyShapes() ?? [];
    const order = (violation: ResourceViolation): number => {
      const index = shapes.findIndex((shape) => shape.path === violation.result_path);
      return index === -1 ? shapes.length : index;
    };
    return (this.validationReport()?.violations ?? [])
      .map((violation) => ({
        ...violation,
        message: this.violationText.describe(violation, this.shapeNameFor(violation)),
      }))
      .sort((a, b) => order(a) - order(b));
  });

  /**
   * The current report's violations grouped by the property path they're against, so each
   * `PropertyField` can be given only the ones relevant to it (see its `[violations]` binding)
   * instead of every field re-filtering the same flat list itself. A `Map`, not a plain object -
   * `result_path` is an arbitrary IRI, not a fixed set of keys, so a `Map`'s `.get`/`.set` avoids
   * the dynamic-property-access lint concern a plain object would raise here.
   */
  protected readonly violationsByPath = computed(() => {
    const byPath = new Map<string, ResourceViolation[]>();
    for (const violation of this.issues()) {
      if (!violation.result_path) {
        continue;
      }
      const existing = byPath.get(violation.result_path) ?? [];
      existing.push(violation);
      byPath.set(violation.result_path, existing);
    }
    return byPath;
  });

  /**
   * Whether anything in the optional fields needs to be seen: a value already in one (editing an
   * existing resource) or a validation issue about one. They stay folded away otherwise.
   */
  private readonly optionalNeedsAttention = computed(() =>
    this.groups().optional.some(
      (shape) =>
        (this.values()[shape.path] ?? []).some((value) => value.trim().length > 0) ||
        (this.linkedRecords()[shape.path] ?? []).length > 0 ||
        (filledRecords(this.nestedValues())[shape.path] ?? []).length > 0 ||
        this.violationsByPath().has(shape.path),
    ),
  );

  // Folded away unless something in them needs seeing - or they are all there is: a class with no
  // required field would otherwise open as a form with nothing visible on it.
  protected readonly optionalOpen = linkedSignal(
    () => this.optionalNeedsAttention() || this.groups().required.length === 0,
  );

  protected onOptionalToggle(event: Event): void {
    this.optionalOpen.set((event.target as HTMLDetailsElement).open);
  }

  private readonly knownPaths = computed(
    () => new Set((this.propertyShapes() ?? []).map((shape) => shape.path)),
  );

  /**
   * Whether clicking this violation in the error sidebar can actually jump anywhere: `false`
   * while showing raw Turtle (no `PropertyField`s are rendered to jump to) or for a violation
   * with no `result_path` (a node-level constraint, not about one property) or one that isn't
   * among the fields currently rendered.
   */
  protected canJumpTo(violation: ResourceViolation): boolean {
    return (
      !this.useRawTurtle() &&
      !!violation.result_path &&
      this.knownPaths().has(violation.result_path)
    );
  }

  /** Scrolls to and focuses the field a sidebar violation entry is about, per `canJumpTo`. */
  protected jumpToViolation(violation: ResourceViolation): void {
    const path = violation.result_path;
    if (!path) {
      return;
    }
    const field =
      this.propertyFields().find((candidate) => candidate.shape().path === path) ??
      this.nestedFields().find((candidate) => candidate.shape().path === path);
    field?.focusAndScrollIntoView();
  }

  /** A violation's matching property's human-readable name, for the sidebar entry's heading. */
  protected shapeNameFor(violation: ResourceViolation): string {
    if (!violation.result_path) {
      return 'General';
    }
    const shape = this.propertyShapes()?.find(
      (candidate) => candidate.path === violation.result_path,
    );
    return shape?.name ?? violation.result_path;
  }

  protected onFieldValuesChange(path: string, next: string[]): void {
    this.values.set({ ...this.values(), [path]: next });
    this.validationReport.set(null);
    this.submitError.set(null);
    this.canOverride.set(false);
  }

  protected onNestedEntriesChange(path: string, entries: readonly NestedEntry[]): void {
    this.nestedValues.set({ ...this.nestedValues(), [path]: entries });
    this.validationReport.set(null);
    this.submitError.set(null);
    this.canOverride.set(false);
  }

  protected onRawTurtleInput(event: Event): void {
    this.rawTurtleText.set((event.target as HTMLTextAreaElement).value);
    this.validationReport.set(null);
    this.submitError.set(null);
    this.canOverride.set(false);
  }

  protected onSchemaPicked(schemaIds: string[]): void {
    this.selectedSchemaId.set(schemaIds[0]);
  }

  protected onTargetClassSelectChange(event: Event): void {
    this.targetClass.set((event.target as HTMLSelectElement).value);
  }

  protected chooseTargetClass(targetClass: string): void {
    this.targetClass.set(targetClass);
  }

  /** Back to choosing what to describe; what was typed for the old type is not carried over. */
  protected changeType(): void {
    this.values.set({});
    this.useRawTurtle.set(false);
    this.validationReport.set(null);
    this.targetClass.set(null);
  }

  /** Skips the generated form for a schema-less document written by hand. */
  protected onPidInput(event: Event): void {
    this.pidInput.set((event.target as HTMLInputElement).value);
  }

  private readonly pidField = viewChild<ElementRef<HTMLInputElement>>('pidField');

  protected writeTurtleDirectly(): void {
    this.useRawTurtle.set(true);
  }

  /**
   * Escape hatch for whatever a real schema does that this generated form can't yet express
   * (see `@health-ri/shacl-form`'s README for what's deferred) - pre-fills the raw-Turtle textarea
   * from the generated document so switching over doesn't lose anything already entered.
   */
  protected switchToRawTurtle(): void {
    const generated = this.currentGeneratedTurtle();
    if (generated !== null) {
      this.rawTurtleText.set(generated);
    }
    this.useRawTurtle.set(true);
  }

  private currentGeneratedTurtle(): string | null {
    const shapes = this.propertyShapes();
    const targetClass = this.targetClass();
    const prefill = this.prefill();
    if (shapes === undefined || targetClass === null || prefill === undefined) {
      return null;
    }
    const creating = !this.isEditMode();
    return valuesToRdf(
      creating ? this.newRecordSubject() : prefill.subject,
      targetClass,
      shapes,
      creating && this.showPidField()
        ? this.subjects.withPidIdentifier(this.values(), shapes, this.pidEntry())
        : this.values(),
      this.isEditMode() ? (this.existingResourceTurtle.value() ?? undefined) : undefined,
      { shapes: this.nestedShapes(), values: this.nestedValues() },
    );
  }

  /**
   * The Turtle either mode would actually submit right now, or `null` if it can't be built yet
   * (or fails the form's own native constraint validation - e.g. the "uri" widget's `type="url"`,
   * see `reportValidity`'s doc comment on the template) - shared by `submit` and `checkValidity`
   * so neither the raw-vs-generated branching nor this guard is duplicated between a real
   * submission and a dry-run check of the exact same content.
   */
  private resolveTurtle(): string | null {
    // Reports (and focuses) the first invalid control itself via the browser's own accessible
    // UI - nothing further to surface here beyond bailing out before any request is made.
    if (this.resourceForm()?.nativeElement.reportValidity() === false) {
      return null;
    }
    if (this.useRawTurtle() || !this.formAvailable()) {
      // Empty (or whitespace-only) Turtle has zero triples, so it vacuously satisfies any SHACL
      // shape - the server has nothing to check it against, not "nothing wrong with it".
      const rawTurtle = this.rawTurtleText();
      if (rawTurtle.trim().length === 0) {
        this.submitError.set('Enter some Turtle before submitting.');
        return null;
      }
      return rawTurtle;
    }
    // An identifier that is not one is shown under its own field; saving it as the record's identity
    // would register the record under an address nobody can resolve.
    if (this.showPidField() && this.pidEntry().error !== null) {
      this.submitError.set(null);
      this.pidField()?.nativeElement.focus();
      return null;
    }
    // Unlike raw Turtle, the generated document always has at least the `rdf:type` triple, so
    // there's no equivalent "reject a vacuously empty submission" check to make here - a
    // required property left blank is something the server's real SHACL validation (with
    // per-field `sh:minCount`) reports precisely via a `ValidationReport`, which is more useful
    // than a generic client-side guess.
    return this.currentGeneratedTurtle();
  }

  /** The schema (if any) the real submit/update call should be checked against right now. */
  private requestedSchemaIds(): string[] {
    const schemaId = this.selectedSchemaId();
    return schemaId === undefined ? [] : [schemaId];
  }

  /**
   * Dry-runs the same SHACL check `submit`/`update` perform server-side, with no side effect -
   * nothing is persisted or indexed either way, and a non-conforming result renders the exact
   * same violations list a failed real submission would, just without leaving the user to
   * guess by actually submitting first.
   */
  protected checkValidity(): void {
    this.submitError.set(null);
    this.validationReport.set(null);
    this.canOverride.set(false);

    const turtle = this.resolveTurtle();
    if (turtle === null) {
      return;
    }
    // An edit of a record linked to schemas is checked as saving would check it: against each of
    // them, at its linked version. Anything else against the chosen schema's latest version.
    const existingId = this.id();
    const schemaIds = this.requestedSchemaIds();
    const editsLinkedRecord = existingId !== undefined && this.editLinks().length > 0;
    if (!editsLinkedRecord && schemaIds.length === 0) {
      this.submitError.set('No schema selected - nothing to check this against.');
      return;
    }

    this.isValidating.set(true);
    const check = editsLinkedRecord
      ? this.resourceService.validateEdit(existingId, turtle)
      : this.resourceService.validate(schemaIds, turtle);
    check.subscribe({
      next: (results) => {
        this.isValidating.set(false);
        this.validationReport.set(combinedReport(results));
        this.focusSummary();
      },
      error: () => {
        this.isValidating.set(false);
        this.submitError.set('Unable to check this resource.');
      },
    });
  }

  /**
   * Submits (or saves an edit to) the resource. Without `force`, a schema the content doesn't
   * conform to blocks the request entirely (see `onSubmitError`, which offers a "save anyway"
   * follow-up); with `force`, the resource is saved regardless, and simply isn't linked to a
   * schema it doesn't actually conform to.
   */
  protected submit(force = false): void {
    this.submitError.set(null);
    this.validationReport.set(null);
    this.canOverride.set(false);

    const turtle = this.resolveTurtle();
    if (turtle === null) {
      return;
    }

    this.isSubmitting.set(true);
    const existingId = this.id();
    const schemaIds = this.requestedSchemaIds();

    if (existingId !== undefined) {
      // `schemaIds` is intentionally not passed here - editing content shouldn't silently touch
      // which schemas this resource is linked to (see `ResourceService.update`'s doc comment);
      // only the currently-linked ones are re-checked.
      this.resourceService.update(existingId, turtle, undefined, force).subscribe({
        next: () => this.onSubmitSuccess(existingId),
        error: (error: HttpErrorResponse) =>
          this.onSubmitError(error, 'Unable to update this resource.'),
      });
    } else {
      this.resourceService.submit(schemaIds, turtle, force).subscribe({
        next: ({ id }) => this.onSubmitSuccess(id),
        error: (error: HttpErrorResponse) =>
          this.onSubmitError(error, 'Unable to submit this resource.'),
      });
    }
  }

  private onSubmitSuccess(resourceId: string): void {
    this.isSubmitting.set(false);
    this.flash.show(this.isEditMode() ? 'Your changes are saved.' : 'The resource is created.');
    void this.router.navigate(['/resources', resourceId]);
  }

  private onSubmitError(error: HttpErrorResponse, fallbackMessage: string): void {
    this.isSubmitting.set(false);
    if (error.status === 422 && isSchemaValidationResults(error.error)) {
      this.validationReport.set(combinedReport(error.error));
      this.droppedLinks.set(
        linksDroppedBy(error.error, this.existingResourceSummary.value()?.schema_links ?? []),
      );
      this.canOverride.set(true);
      this.focusSummary();
    } else {
      this.submitError.set(conflictMessage(error) ?? fallbackMessage);
    }
  }
}
