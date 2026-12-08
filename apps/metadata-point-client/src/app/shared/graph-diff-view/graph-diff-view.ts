import { Component, computed, input } from '@angular/core';

export interface GraphDiffLines {
  added: readonly string[];
  removed: readonly string[];
}

/**
 * Renders a structural graph diff (see the server's `shacl_validation::diff`) as an added/removed
 * canonical-triple-line list. Each entry is already one canonicalized RDF triple, not a line of
 * the original Turtle source — see that function's own doc comment for the blank-node caveat on
 * how precise this can be.
 */
@Component({
  selector: 'mdp-graph-diff-view',
  imports: [],
  templateUrl: './graph-diff-view.html',
  styleUrl: './graph-diff-view.scss',
})
export class GraphDiffView {
  readonly diff = input.required<GraphDiffLines>();

  protected readonly hasChanges = computed(
    () => this.diff().added.length > 0 || this.diff().removed.length > 0,
  );
}
