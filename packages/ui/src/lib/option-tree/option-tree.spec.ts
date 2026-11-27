import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { OptionTree, type OptionTreeLabels, type TreeNode, UNLOADED } from './option-tree';

const LABELS: OptionTreeLabels = { loading: 'Loading…', chosen: 'chosen', empty: 'Nothing here.' };

const DPV = 'https://w3id.org/dpv#';

function node(name: string, children?: readonly TreeNode[] | typeof UNLOADED): TreeNode {
  return { option: { key: `${DPV}${name}`, label: name }, children };
}

const RESEARCH = node('ResearchAndDevelopment', [
  node('AcademicResearch'),
  node('CommercialResearch'),
]);
const SERVICE = node('ServiceProvision', UNLOADED);
const NODES: readonly TreeNode[] = [RESEARCH, SERVICE, node('Marketing')];

@Component({
  imports: [OptionTree],
  templateUrl: './option-tree.spec.host.html',
})
class TestHost {
  readonly nodes = signal<readonly TreeNode[]>(NODES);
  readonly selected = signal<readonly string[]>([]);
  readonly multiple = signal(true);
  readonly disabled = signal(false);
  readonly labels = LABELS;
  readonly picked: string[] = [];
  readonly expanded: string[] = [];
}

describe('OptionTree', () => {
  let fixture: ComponentFixture<TestHost>;

  function items(): HTMLElement[] {
    return Array.from(fixture.nativeElement.querySelectorAll('[role="treeitem"]'));
  }

  function item(name: string): HTMLElement {
    const found = items().find((row) => row.title === `${DPV}${name}`);
    if (!found) {
      throw new Error(`no row ${name}`);
    }
    return found;
  }

  function press(row: HTMLElement, key: string): void {
    row.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    fixture.detectChanges();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();
  });

  it('is a named, multi-select tree showing the top level, collapsed', () => {
    const tree = fixture.nativeElement.querySelector('[role="tree"]') as HTMLElement;
    expect(tree.getAttribute('aria-label')).toBe('Purpose');
    expect(tree.getAttribute('aria-multiselectable')).toBe('true');
    expect(items().map((row) => row.textContent?.trim())).toEqual([
      'ResearchAndDevelopment',
      'ServiceProvision',
      'Marketing',
    ]);
    expect(item('ResearchAndDevelopment').getAttribute('aria-expanded')).toBe('false');
    expect(item('Marketing').getAttribute('aria-expanded')).toBeNull();
    expect(item('ServiceProvision').getAttribute('aria-posinset')).toBe('2');
    expect(item('ServiceProvision').getAttribute('aria-setsize')).toBe('3');
  });

  it('has one tab stop, the first row', () => {
    expect(items().map((row) => row.tabIndex)).toEqual([0, -1, -1]);
  });

  it('opens a loaded branch with ArrowRight and steps into it with a second press', () => {
    const research = item('ResearchAndDevelopment');
    press(research, 'ArrowRight');
    expect(research.getAttribute('aria-expanded')).toBe('true');
    expect(item('AcademicResearch').getAttribute('aria-level')).toBe('2');
    expect(fixture.componentInstance.expanded).toEqual([]);

    press(research, 'ArrowRight');
    expect(document.activeElement).toBe(item('AcademicResearch'));
    expect(item('AcademicResearch').tabIndex).toBe(0);
  });

  it('steps out to the parent with ArrowLeft, then closes it', () => {
    press(item('ResearchAndDevelopment'), 'ArrowRight');
    press(item('CommercialResearch'), 'ArrowLeft');
    expect(document.activeElement).toBe(item('ResearchAndDevelopment'));
    press(item('ResearchAndDevelopment'), 'ArrowLeft');
    expect(items()).toHaveLength(3);
  });

  it('moves with ArrowDown, ArrowUp, Home and End through the visible rows', () => {
    press(item('ResearchAndDevelopment'), 'ArrowDown');
    expect(document.activeElement).toBe(item('ServiceProvision'));
    press(item('ServiceProvision'), 'End');
    expect(document.activeElement).toBe(item('Marketing'));
    press(item('Marketing'), 'ArrowUp');
    expect(document.activeElement).toBe(item('ServiceProvision'));
    press(item('ServiceProvision'), 'Home');
    expect(document.activeElement).toBe(item('ResearchAndDevelopment'));
  });

  it('does not offer a withdrawn concept, but lets one already chosen be unchosen', () => {
    const OLD = `${DPV}Old`;
    fixture.componentInstance.nodes.set([
      { option: { key: OLD, label: 'Old', deprecated: true } },
      node('Marketing'),
    ]);
    fixture.detectChanges();
    item('Old').click();
    expect(fixture.componentInstance.picked).toEqual([]);
    expect(item('Old').getAttribute('aria-disabled')).toBe('true');

    fixture.componentInstance.selected.set([OLD]);
    fixture.detectChanges();
    item('Old').click();
    expect(fixture.componentInstance.picked).toEqual([OLD]);
  });

  it('asks for an unloaded branch and shows it loading until its children arrive', () => {
    press(item('ServiceProvision'), 'ArrowRight');
    expect(fixture.componentInstance.expanded).toEqual([`${DPV}ServiceProvision`]);
    expect(item('ServiceProvision').getAttribute('aria-busy')).toBe('true');
    expect(item('ServiceProvision').textContent).toContain('Loading…');

    fixture.componentInstance.nodes.set([
      RESEARCH,
      node('ServiceProvision', [node('CustomerCare')]),
      node('Marketing'),
    ]);
    fixture.detectChanges();
    expect(item('ServiceProvision').getAttribute('aria-busy')).toBeNull();
    expect(item('CustomerCare').getAttribute('aria-level')).toBe('2');
  });

  it('opens a branch from its chevron without choosing it', () => {
    const chevron =
      item('ResearchAndDevelopment').querySelector<HTMLElement>('.option-tree__toggle');
    chevron?.click();
    fixture.detectChanges();
    expect(item('ResearchAndDevelopment').getAttribute('aria-expanded')).toBe('true');
    expect(fixture.componentInstance.picked).toEqual([]);
  });

  it('chooses a row with Enter, Space or a click', () => {
    press(item('Marketing'), 'Enter');
    press(item('Marketing'), ' ');
    item('ResearchAndDevelopment').click();
    expect(fixture.componentInstance.picked).toEqual([
      `${DPV}Marketing`,
      `${DPV}Marketing`,
      `${DPV}ResearchAndDevelopment`,
    ]);
  });

  it('marks the chosen rows selected and counts them under a collapsed parent', () => {
    fixture.componentInstance.selected.set([`${DPV}AcademicResearch`, `${DPV}Marketing`]);
    fixture.detectChanges();
    expect(item('Marketing').getAttribute('aria-selected')).toBe('true');
    expect(item('ServiceProvision').getAttribute('aria-selected')).toBe('false');
    const count = item('ResearchAndDevelopment').querySelector('.option-tree__count');
    expect(count?.textContent?.replace(/\s+/g, ' ').trim()).toBe('1 chosen');
  });

  it('chooses nothing while disabled, but still opens branches', () => {
    fixture.componentInstance.disabled.set(true);
    fixture.detectChanges();
    press(item('Marketing'), 'Enter');
    press(item('ResearchAndDevelopment'), 'ArrowRight');
    expect(fixture.componentInstance.picked).toEqual([]);
    expect(item('ResearchAndDevelopment').getAttribute('aria-expanded')).toBe('true');
  });

  it('is a single-select tree for one value', () => {
    fixture.componentInstance.multiple.set(false);
    fixture.detectChanges();
    const tree = fixture.nativeElement.querySelector('[role="tree"]') as HTMLElement;
    expect(tree.getAttribute('aria-multiselectable')).toBeNull();
  });

  it('says so when there is nothing to choose', () => {
    fixture.componentInstance.nodes.set([]);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent.trim()).toBe('Nothing here.');
  });
});
