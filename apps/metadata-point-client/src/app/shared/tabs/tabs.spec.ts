import { TestBed } from '@angular/core/testing';
import { type Tab, Tabs } from './tabs';

const TABS: Tab[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'rdf', label: 'RDF' },
  { id: 'schemas', label: 'Schemas (1)' },
];

function render(active: string) {
  const fixture = TestBed.createComponent(Tabs);
  fixture.componentRef.setInput('tabs', TABS);
  fixture.componentRef.setInput('active', active);
  fixture.componentRef.setInput('idPrefix', 'resource-tab');
  const changes: string[] = [];
  fixture.componentInstance.activeChange.subscribe((id) => changes.push(id));
  fixture.detectChanges();
  return { fixture, element: fixture.nativeElement as HTMLElement, changes };
}

describe('Tabs', () => {
  it('marks only the active tab as selected and focusable', () => {
    const { element } = render('rdf');

    const tabs = Array.from(element.querySelectorAll<HTMLElement>('[role="tab"]'));
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual([
      'false',
      'true',
      'false',
    ]);
    expect(tabs.map((tab) => tab.getAttribute('tabindex'))).toEqual(['-1', '0', '-1']);
    expect(tabs[1]?.id).toBe('resource-tab-rdf');
  });

  it('emits the clicked tab', () => {
    const { element, changes } = render('overview');

    element.querySelectorAll<HTMLElement>('[role="tab"]')[2]?.click();

    expect(changes).toEqual(['schemas']);
  });

  it('moves with the arrow keys, wrapping at both ends, and with Home and End', () => {
    const { element, changes } = render('overview');
    const tab = element.querySelector('[role="tab"]') as HTMLElement;
    const press = (key: string) =>
      tab.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

    press('ArrowLeft');
    press('ArrowRight');
    press('End');
    press('Home');
    press('Enter');

    expect(changes).toEqual(['schemas', 'rdf', 'schemas', 'overview']);
  });
});
