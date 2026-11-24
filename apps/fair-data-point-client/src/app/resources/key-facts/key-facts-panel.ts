import { Component, computed, inject, input } from '@angular/core';
import type { ResourceView } from '@health-ri/shacl-form';
import { KeyFactsService, NOT_STATED } from './key-facts';

/** Only web addresses become links: a resource's own data decides what an IRI looks like. */
const WEB_ADDRESS = /^https?:\/\//i;

/**
 * What a reader deciding whether to use a record needs at a glance (licence, how to get it, who
 * publishes it, when it changed), above the full list of its properties. Presentational: the
 * facts come from `KeyFactsService`.
 */
@Component({
  selector: 'fdp-key-facts',
  templateUrl: './key-facts-panel.html',
  styleUrl: './key-facts-panel.scss',
})
export class KeyFactsPanel {
  readonly view = input.required<ResourceView>();
  /** The record's own IRI; shown as a persistent-identifier link when it is one. */
  readonly subjectIri = input<string | null>(null);

  private readonly keyFacts = inject(KeyFactsService);

  protected readonly notStated = NOT_STATED;
  protected readonly facts = computed(() => this.keyFacts.of(this.view(), this.subjectIri()));

  protected isLink(iri: string | null): iri is string {
    return iri !== null && WEB_ADDRESS.test(iri);
  }
}
