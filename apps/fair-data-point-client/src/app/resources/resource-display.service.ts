import { Service } from '@angular/core';
import { readableName } from '@health-ri/shacl-form';
import type { Me } from '../core/me.model';
import { shortTargetClassLabel } from '../shared/target-class-pills/target-class-pills';
import type { ResourceSummary } from './resource.model';

/** What a resource with no label-like property is called: its id says nothing a person can use. */
export const UNTITLED_RESOURCE = 'Untitled resource';

/** How the current user's own resources are labelled instead of by name. */
export const OWN_RESOURCE_OWNER = 'You';

/** An owner whose name was not stored (resources that predate it being kept). */
export const UNKNOWN_OWNER = 'Unknown';

/** A run of text, flagged when it is the part a search matched. */
export interface TextSegment {
  readonly text: string;
  readonly match: boolean;
}

/**
 * How a resource is presented in lists and headings: what it is called, what kind of thing it is,
 * who owns it, and where a search term matched. Pure presentation rules with no template or
 * request in them, so every screen that shows a resource says the same thing the same way.
 */
@Service()
export class ResourceDisplayService {
  title(resource: Pick<ResourceSummary, 'title'>): string {
    return resource.title ?? UNTITLED_RESOURCE;
  }

  /** A type IRI as a name a person can read: `Dataset`, `Data service`, not `dcat#DataService`. */
  typeLabel(iri: string): string {
    return readableName(iri);
  }

  /**
   * The labels of a set of types shown side by side (a filter's options). Two types from different
   * vocabularies can read the same (`dcat#Dataset` and `schema#Dataset`); those keep their
   * vocabulary in front so the reader can still tell them apart.
   */
  typeLabelsAmong(iris: readonly string[]): ReadonlyMap<string, string> {
    const readable = iris.map((iri) => ({ iri, label: this.typeLabel(iri) }));
    const counts = new Map<string, number>();
    for (const { label } of readable) {
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return new Map(
      readable.map(({ iri, label }) => [
        iri,
        (counts.get(label) ?? 0) > 1 ? shortTargetClassLabel(iri) : label,
      ]),
    );
  }

  /** The resource's types as short labels, in the order stored. */
  typeLabels(resource: Pick<ResourceSummary, 'types'>): string[] {
    return resource.types.map((iri) => this.typeLabel(iri));
  }

  ownerLabel(
    resource: Pick<ResourceSummary, 'owner_subject' | 'owner_name'>,
    me: Pick<Me, 'sub'> | undefined,
  ): string {
    if (me !== undefined && me.sub === resource.owner_subject) {
      return OWN_RESOURCE_OWNER;
    }
    return resource.owner_name ?? UNKNOWN_OWNER;
  }

  /**
   * Splits `text` around every case-insensitive occurrence of `term`, so a template can wrap the
   * matches in `<mark>` without ever binding HTML. An empty term is one unmatched segment.
   */
  highlight(text: string, term: string): TextSegment[] {
    const needle = term.trim().toLowerCase();
    if (needle === '') {
      return [{ text, match: false }];
    }
    const haystack = text.toLowerCase();
    const segments: TextSegment[] = [];
    let cursor = 0;
    for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, cursor)) {
      if (at > cursor) {
        segments.push({ text: text.slice(cursor, at), match: false });
      }
      segments.push({ text: text.slice(at, at + needle.length), match: true });
      cursor = at + needle.length;
    }
    if (cursor < text.length) {
      segments.push({ text: text.slice(cursor), match: false });
    }
    return segments;
  }
}
