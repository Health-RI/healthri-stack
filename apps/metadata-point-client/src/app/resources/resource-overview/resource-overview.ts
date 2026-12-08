import { NgTemplateOutlet } from '@angular/common';
import { Component, input } from '@angular/core';
import type { ResourceView } from '@health-ri/shacl-form';

/** Only web addresses become links: a resource's own data decides what an IRI looks like. */
const WEB_ADDRESS = /^https?:\/\//i;

/**
 * A resource read as labelled rows: each property with its values, linked nodes by their own
 * label, and nested nodes (a contact point) unfolded beneath the property that holds them.
 */
@Component({
  selector: 'fdp-resource-overview',
  imports: [NgTemplateOutlet],
  templateUrl: './resource-overview.html',
  styleUrl: './resource-overview.scss',
})
export class ResourceOverview {
  readonly view = input.required<ResourceView>();

  protected isLink(iri: string | null): iri is string {
    return iri !== null && WEB_ADDRESS.test(iri);
  }
}
