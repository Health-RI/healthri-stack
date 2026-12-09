import { Component, computed, input, signal } from '@angular/core';

const DEFAULT_VISIBLE_COUNT = 6;

/**
 * Shortens a class IRI for display: the last path segment plus the fragment, e.g.
 * `http://data.europa.eu/eli/ontology#LegalResource` -> `ontology#LegalResource`, or
 * `http://www.w3.org/ns/dcat#Dataset` -> `dcat#Dataset`. Falls back to the bare local name
 * (segment after the last `/`, or `:` for a `urn:`) when the IRI has no fragment at all.
 */
export function shortTargetClassLabel(iri: string): string {
  const hashIndex = iri.lastIndexOf('#');
  if (hashIndex === -1) {
    // `urn:ns:Thing` has no `/` to split on, so its last `:`-separated part is the name.
    return iri.slice(Math.max(iri.lastIndexOf('/'), iri.lastIndexOf(':')) + 1);
  }
  const fragment = iri.slice(hashIndex + 1);
  const pathBeforeFragment = iri.slice(0, hashIndex);
  const lastSegment = pathBeforeFragment.slice(pathBeforeFragment.lastIndexOf('/') + 1);
  return lastSegment ? `${lastSegment}#${fragment}` : fragment;
}

/**
 * Renders a schema's `target_classes` as compact pills instead of one full IRI per line — full
 * IRIs regularly ran to dozens of entries once real upstream specs (DCAT-AP, Health-RI) were
 * seeded, each one wide enough to dominate the page. Shows only the first `visibleCount` pills
 * until expanded, and the full IRI as a hover title on each one.
 */
@Component({
  selector: 'mdp-target-class-pills',
  imports: [],
  templateUrl: './target-class-pills.html',
  styleUrl: './target-class-pills.scss',
})
export class TargetClassPills {
  readonly targetClasses = input.required<readonly string[]>();
  readonly visibleCount = input(DEFAULT_VISIBLE_COUNT);

  protected readonly expanded = signal(false);

  protected readonly shownClasses = computed(() =>
    this.expanded() ? this.targetClasses() : this.targetClasses().slice(0, this.visibleCount()),
  );

  protected readonly hiddenCount = computed(() =>
    Math.max(0, this.targetClasses().length - this.visibleCount()),
  );

  protected readonly shortLabel = shortTargetClassLabel;

  protected toggleExpanded(): void {
    this.expanded.update((value) => !value);
  }
}
