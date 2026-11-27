import { Component, ElementRef, computed, inject, input, output, signal } from '@angular/core';
import type { PickerOption } from '../option-picker/picker-option';

/** The value of `TreeNode.children` for a branch whose narrower concepts are not loaded yet. */
export const UNLOADED = 'unloaded';

/** One concept in the tree, with the narrower concepts under it. */
export interface TreeNode {
  readonly option: PickerOption;
  /**
   * The narrower concepts: the loaded list, `UNLOADED` for a branch that has some that are not
   * loaded yet (opening it emits `expand` and shows a loading line until the consumer sets the
   * list), or unset (or empty) for a leaf. One field, so a node cannot say "has children" and
   * "has none" at once.
   */
  readonly children?: readonly TreeNode[] | typeof UNLOADED;
  /**
   * How many chosen values sit below this concept, when the consumer knows more than the loaded
   * branch shows (the original's server-side count); counted from the loaded branch otherwise.
   */
  readonly chosenBelow?: number;
}

/** The words the tree shows or announces; the app's to word. */
export interface OptionTreeLabels {
  /** Beside an opened branch whose children are on their way, e.g. "Loading…". */
  readonly loading: string;
  /** After the count of chosen values below a concept, e.g. "chosen" gives "3 chosen". */
  readonly chosen: string;
  /** The tree with no concepts at all, e.g. "Nothing to choose here." */
  readonly empty: string;
}

/** One visible line of the tree, flattened, so keyboard movement is a step through a list. */
interface TreeRow {
  readonly node: TreeNode;
  readonly key: string;
  readonly level: number;
  readonly posinset: number;
  readonly setsize: number;
  readonly parent: string | null;
  readonly isParent: boolean;
  readonly expanded: boolean;
  readonly loading: boolean;
  readonly chosenBelow: number;
}

function isParent(node: TreeNode): boolean {
  return node.children === UNLOADED || (node.children?.length ?? 0) > 0;
}

/** The narrower concepts of a node, when they are loaded. */
function loadedChildren(node: TreeNode): readonly TreeNode[] | undefined {
  return node.children === UNLOADED ? undefined : node.children;
}

function countChosen(nodes: readonly TreeNode[] | undefined, chosen: ReadonlySet<string>): number {
  let count = 0;
  for (const node of nodes ?? []) {
    count += (chosen.has(node.option.key) ? 1 : 0) + countChosen(loadedChildren(node), chosen);
  }
  return count;
}

/**
 * A vocabulary's hierarchy as an expandable tree, following the WAI-ARIA tree view pattern:
 * ported from fairdata-form's browse drawer (`_vocabulary_browse_region.html`, `option-browse.js`),
 * which showed one level at a time; here the levels open in place.
 *
 * A row chooses its concept (a checkbox look in a multi-value field, a radio look in a one-value
 * one); its chevron opens the level below. Choosing a broader concept never chooses or requires
 * its children: it is a valid, less specific answer. A collapsed parent shows how many values
 * are chosen below it.
 *
 * Purely presentational: the consumer gives the `nodes` (and adds a branch's `children` once it
 * has them), the `selected` keys, and gets `pick` with the option the user chose or unchose and
 * `expand` with the key of a branch opened before its children were loaded. Which branches are
 * open is the tree's own display state.
 *
 * Keyboard (APG): Up/Down move between visible rows, Right opens a branch or steps into it, Left
 * closes it or steps out to the parent, Home/End go to the first and last row, Enter and Space
 * choose. One tab stop (roving tabindex).
 */
@Component({
  selector: 'ui-option-tree',
  templateUrl: './option-tree.html',
  styleUrl: './option-tree.scss',
})
export class OptionTree {
  readonly nodes = input.required<readonly TreeNode[]>();
  /** The chosen keys. */
  readonly selected = input<readonly string[]>([]);
  readonly multiple = input(false);
  /** The tree's accessible name, e.g. the field's label. */
  readonly label = input.required<string>();
  readonly labels = input.required<OptionTreeLabels>();
  readonly disabled = input(false);

  /** The user chose or unchose this option. */
  readonly pick = output<PickerOption>();
  /** The user opened this branch and its children are not loaded yet. */
  readonly expand = output<string>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly expanded = signal<ReadonlySet<string>>(new Set());
  private readonly focusedKey = signal<string | null>(null);

  protected readonly chosen = computed(() => new Set(this.selected()));

  protected readonly rows = computed((): readonly TreeRow[] => {
    const rows: TreeRow[] = [];
    const expanded = this.expanded();
    const chosen = this.chosen();
    const visit = (nodes: readonly TreeNode[], level: number, parent: string | null): void => {
      nodes.forEach((node, index) => {
        const key = node.option.key;
        const open = isParent(node) && expanded.has(key);
        rows.push({
          node,
          key,
          level,
          posinset: index + 1,
          setsize: nodes.length,
          parent,
          isParent: isParent(node),
          expanded: open,
          loading: open && node.children === UNLOADED,
          chosenBelow: node.chosenBelow ?? countChosen(loadedChildren(node), chosen),
        });
        const children = loadedChildren(node);
        if (open && children !== undefined) {
          visit(children, level + 1, key);
        }
      });
    };
    visit(this.nodes(), 1, null);
    return rows;
  });

  /** The one row in the tab order: the last one focused, while it is still visible. */
  protected readonly tabStop = computed(() => {
    const rows = this.rows();
    const focused = this.focusedKey();
    return rows.some((row) => row.key === focused) ? focused : (rows[0]?.key ?? null);
  });

  protected onFocus(row: TreeRow): void {
    this.focusedKey.set(row.key);
  }

  /** A withdrawn concept is never offered, but one already chosen can still be unchosen. */
  protected unavailable(row: TreeRow): boolean {
    return row.node.option.deprecated === true && !this.chosen().has(row.key);
  }

  protected choose(row: TreeRow): void {
    if (!this.disabled() && !this.unavailable(row)) {
      this.pick.emit(row.node.option);
    }
  }

  protected toggleExpanded(row: TreeRow, event?: Event): void {
    event?.stopPropagation();
    this.setExpanded(row, !row.expanded);
    this.focusRow(row.key);
  }

  protected onKeydown(event: KeyboardEvent, row: TreeRow): void {
    const rows = this.rows();
    const index = rows.findIndex((candidate) => candidate.key === row.key);
    let target: TreeRow | undefined;
    switch (event.key) {
      case 'ArrowDown':
        target = rows[index + 1];
        break;
      case 'ArrowUp':
        target = rows[index - 1];
        break;
      case 'Home':
        target = rows[0];
        break;
      case 'End':
        target = rows.at(-1);
        break;
      case 'ArrowRight':
        if (row.isParent && !row.expanded) {
          this.setExpanded(row, true);
        } else if (row.expanded) {
          target = rows[index + 1]?.parent === row.key ? rows[index + 1] : undefined;
        }
        break;
      case 'ArrowLeft':
        if (row.expanded) {
          this.setExpanded(row, false);
        } else {
          target = rows.find((candidate) => candidate.key === row.parent);
        }
        break;
      case 'Enter':
      case ' ':
        this.choose(row);
        break;
      default:
        return;
    }
    event.preventDefault();
    if (target) {
      this.focusRow(target.key);
    }
  }

  private setExpanded(row: TreeRow, open: boolean): void {
    if (!row.isParent || open === row.expanded) {
      return;
    }
    this.expanded.update((keys) => {
      const next = new Set(keys);
      if (open) {
        next.add(row.key);
      } else {
        next.delete(row.key);
      }
      return next;
    });
    if (open && row.node.children === UNLOADED) {
      this.expand.emit(row.key);
    }
  }

  /** Moves the tab stop and the focus to a visible row (rendered already: it is in `rows`). */
  private focusRow(key: string): void {
    this.focusedKey.set(key);
    const index = this.rows().findIndex((row) => row.key === key);
    const items = this.host.nativeElement.querySelectorAll<HTMLElement>('[role="treeitem"]');
    items.item(index)?.focus();
  }
}
