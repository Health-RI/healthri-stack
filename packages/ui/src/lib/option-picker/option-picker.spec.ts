import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { type TreeNode, UNLOADED } from '../option-tree/option-tree';
import { OptionPicker, type OptionPickerLabels } from './option-picker';
import type { PickerOption } from './picker-option';
import type { PresentationMode } from './presentation-mode';

const LABELS: OptionPickerLabels = {
  placeholder: 'Choose or type to filter…',
  searchPlaceholder: 'Type to search…',
  iriPlaceholder: 'Search or enter IRI',
  noMatches: 'No matches.',
  searching: 'Searching…',
  clearChoice: 'Clear choice',
  browse: 'Browse',
  remove: 'Remove',
  iri: 'IRI',
  deprecated: 'withdrawn',
  loading: 'Loading…',
  chosen: 'chosen',
  empty: 'Nothing to choose here.',
};

const THEME = 'http://publications.europa.eu/resource/authority/data-theme/';

function theme(code: string, label: string, group?: string): PickerOption {
  return { key: `${THEME}${code}`, label, description: code, group };
}

const HEALTH = theme('HEAL', 'Health');
const SCIENCE = theme('TECH', 'Science and technology');
const SOCIETY = theme('SOCI', 'Population and society');
const THEMES = [HEALTH, SCIENCE, SOCIETY];

@Component({
  imports: [OptionPicker],
  templateUrl: './option-picker.spec.host.html',
})
class TestHost {
  readonly mode = signal<PresentationMode>('dropdown');
  readonly multiple = signal(true);
  readonly options = signal<readonly PickerOption[]>(THEMES);
  readonly tree = signal<readonly TreeNode[]>([]);
  readonly selected = signal<readonly PickerOption[]>([]);
  readonly freeIri = signal(false);
  readonly loading = signal(false);
  readonly required = signal(false);
  readonly disabled = signal(false);
  readonly labels = LABELS;
  readonly values: (readonly string[])[] = [];
  readonly searches: string[] = [];
  readonly expanded: string[] = [];
}

describe('OptionPicker', () => {
  let fixture: ComponentFixture<TestHost>;
  let host: TestHost;

  function root(): HTMLElement {
    return fixture.nativeElement.querySelector('ui-option-picker');
  }

  function combobox(): HTMLInputElement {
    return root().querySelector('[role="combobox"]') as HTMLInputElement;
  }

  function listbox(): HTMLElement {
    return root().querySelector('[role="listbox"]') as HTMLElement;
  }

  /** The labels of the options the listbox shows, or null while it is closed. */
  function shown(): string[] | null {
    if (listbox().hidden) {
      return null;
    }
    return Array.from(listbox().querySelectorAll('[role="option"]')).map(
      (option) => option.querySelector('.option-picker__option-label')?.textContent?.trim() ?? '',
    );
  }

  function chips(): string[] {
    return Array.from(root().querySelectorAll('.option-chip__text')).map(
      (chip) => chip.textContent?.trim() ?? '',
    );
  }

  function type(text: string): void {
    combobox().value = text;
    combobox().dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function press(key: string): void {
    combobox().dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
    fixture.detectChanges();
  }

  function focus(): void {
    combobox().dispatchEvent(new Event('focus'));
    fixture.detectChanges();
  }

  function blur(): void {
    combobox().dispatchEvent(new Event('blur'));
    fixture.detectChanges();
  }

  function mousedown(label: string): void {
    const option = Array.from(listbox().querySelectorAll<HTMLElement>('[role="option"]')).find(
      (candidate) => candidate.textContent?.includes(label),
    );
    option?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    fixture.detectChanges();
  }

  function setup(change: (host: TestHost) => void): void {
    change(host);
    fixture.detectChanges();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    host = fixture.componentInstance;
  });

  describe('list', () => {
    it('shows every option as a checkbox with its description, in its group', () => {
      setup((h) => {
        h.mode.set('list');
        h.options.set([theme('HEAL', 'Health', 'EU themes'), theme('SOCI', 'Society', 'Local')]);
        h.selected.set([theme('HEAL', 'Health', 'EU themes')]);
      });
      const boxes = Array.from(root().querySelectorAll<HTMLInputElement>('input[type=checkbox]'));
      expect(boxes.map((box) => box.checked)).toEqual([true, false]);
      expect(root().querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('Theme');
      expect(
        Array.from(root().querySelectorAll('.option-picker__group-label')).map((group) =>
          group.textContent?.trim(),
        ),
      ).toEqual(['EU themes', 'Local']);
      expect(root().querySelector('label')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
        'Health HEAL',
      );
    });

    it('adds and removes a value when a checkbox changes', () => {
      setup((h) => h.mode.set('list'));
      const boxes = root().querySelectorAll<HTMLInputElement>('input[type=checkbox]');
      boxes[1].click();
      fixture.detectChanges();
      boxes[0].click();
      fixture.detectChanges();
      boxes[1].click();
      fixture.detectChanges();
      expect(host.values).toEqual([[SCIENCE.key], [SCIENCE.key, HEALTH.key], [HEALTH.key]]);
      expect(host.selected()).toEqual([HEALTH]);
    });

    it('is a group of radios for one value, with a Clear choice once one is chosen', () => {
      setup((h) => {
        h.mode.set('list');
        h.multiple.set(false);
      });
      expect(root().querySelector('.option-picker__clear')).toBeNull();
      root().querySelectorAll<HTMLInputElement>('input[type=radio]')[2].click();
      fixture.detectChanges();
      expect(host.values).toEqual([[SOCIETY.key]]);

      const clear = root().querySelector<HTMLButtonElement>('.option-picker__clear');
      expect(clear?.textContent?.trim()).toBe('Clear choice');
      clear?.click();
      fixture.detectChanges();
      expect(host.values.at(-1)).toEqual([]);
    });

    it('offers no Clear choice for a required value', () => {
      setup((h) => {
        h.mode.set('list');
        h.multiple.set(false);
        h.required.set(true);
        h.selected.set([HEALTH]);
      });
      expect(root().querySelector('.option-picker__clear')).toBeNull();
    });

    it('keeps a chosen value the list does not offer as a removable chip', () => {
      const unknown: PickerOption = { key: `${THEME}OLD`, label: 'Old theme', deprecated: true };
      setup((h) => {
        h.mode.set('list');
        h.selected.set([HEALTH, unknown]);
      });
      expect(chips()).toEqual(['Old theme']);
      root().querySelector<HTMLButtonElement>('.option-chip__remove')?.click();
      expect(host.values).toEqual([[HEALTH.key]]);
    });
  });

  describe('dropdown, several values', () => {
    beforeEach(() => setup(() => undefined));

    it('is a combobox named by the field that opens on focus with every option', () => {
      expect(combobox().getAttribute('aria-label')).toBe('Theme');
      expect(combobox().getAttribute('aria-expanded')).toBe('false');
      expect(combobox().placeholder).toBe('Choose or type to filter…');
      focus();
      expect(combobox().getAttribute('aria-expanded')).toBe('true');
      expect(listbox().getAttribute('aria-multiselectable')).toBe('true');
      expect(shown()).toEqual(['Health', 'Science and technology', 'Population and society']);
    });

    it('filters while the user types, and says so when nothing matches', () => {
      focus();
      type('SCI');
      expect(shown()).toEqual(['Science and technology']);
      type('weather');
      expect(shown()).toEqual([]);
      expect(listbox().textContent).toContain('No matches.');
    });

    it('moves the active option with the arrow keys, wrapping, and picks it with Enter', () => {
      focus();
      press('ArrowDown');
      expect(combobox().getAttribute('aria-activedescendant')).toBe(
        listbox().querySelectorAll('[role="option"]')[0].id,
      );
      press('ArrowUp');
      expect(combobox().getAttribute('aria-activedescendant')).toBe(
        listbox().querySelectorAll('[role="option"]')[2].id,
      );
      press('Enter');
      expect(host.values).toEqual([[SOCIETY.key]]);
      expect(chips()).toEqual(['Population and society']);
      expect(shown()).toBeNull();
    });

    it('picks with the pointer, clears the text and stops offering what is chosen', () => {
      focus();
      type('heal');
      mousedown('Health');
      expect(chips()).toEqual(['Health']);
      expect(combobox().value).toBe('');
      combobox().click();
      fixture.detectChanges();
      expect(shown()).toEqual(['Science and technology', 'Population and society']);
    });

    it('removes a chip and moves the focus back to the input', () => {
      host.selected.set([HEALTH, SCIENCE]);
      fixture.detectChanges();
      root().querySelector<HTMLButtonElement>('.option-chip__remove')?.click();
      fixture.detectChanges();
      expect(host.values).toEqual([[SCIENCE.key]]);
      expect(chips()).toEqual(['Science and technology']);
      expect(document.activeElement).toBe(combobox());
    });

    it('closes on Escape', () => {
      focus();
      press('Escape');
      expect(shown()).toBeNull();
    });
  });

  describe('dropdown, one value', () => {
    beforeEach(() =>
      setup((h) => {
        h.multiple.set(false);
        h.selected.set([HEALTH]);
      }),
    );

    it('shows the chosen label in the input, and lists it as selected on a click', () => {
      expect(combobox().value).toBe('Health');
      expect(root().querySelector('ui-option-chip')).toBeNull();
      focus();
      expect(shown()).toBeNull();
      combobox().click();
      fixture.detectChanges();
      expect(shown()).toEqual(['Health', 'Science and technology', 'Population and society']);
      expect(listbox().querySelector('[aria-selected="true"]')?.textContent).toContain('Health');
    });

    it('replaces the value with the option picked', () => {
      type('pop');
      press('ArrowDown');
      press('Enter');
      expect(host.values).toEqual([[SOCIETY.key]]);
      expect(combobox().value).toBe('Population and society');
    });

    it('clears the value when the input is left empty', () => {
      type('');
      blur();
      expect(host.values).toEqual([[]]);
    });

    it('puts the chosen label back when the input is left with other text', () => {
      type('scie');
      blur();
      expect(host.values).toEqual([]);
      expect(combobox().value).toBe('Health');
    });

    it('puts the chosen label back on Escape', () => {
      type('scie');
      press('Escape');
      expect(combobox().value).toBe('Health');
      expect(shown()).toBeNull();
    });
  });

  describe('search', () => {
    beforeEach(() =>
      setup((h) => {
        h.mode.set('search');
        h.options.set([]);
      }),
    );

    it('asks the consumer for matches as the user types, opening from two characters', () => {
      expect(combobox().placeholder).toBe('Type to search…');
      type('h');
      expect(host.searches).toEqual(['h']);
      expect(shown()).toBeNull();
      type('he ');
      expect(host.searches).toEqual(['h', 'he']);
      expect(shown()).toEqual([]);
    });

    it('says it is searching, then shows the matches, or that there are none', () => {
      host.loading.set(true);
      type('hea');
      expect(listbox().textContent).toContain('Searching…');

      host.loading.set(false);
      host.options.set([HEALTH]);
      fixture.detectChanges();
      expect(shown()).toEqual(['Health']);
      expect(listbox().textContent).not.toContain('Searching…');

      host.options.set([]);
      fixture.detectChanges();
      expect(listbox().textContent).toContain('No matches.');
    });

    it('does not reopen the old matches on a click after a one-value pick', () => {
      host.multiple.set(false);
      type('hea');
      host.options.set([HEALTH]);
      fixture.detectChanges();
      mousedown('Health');
      expect(combobox().value).toBe('Health');
      combobox().click();
      fixture.detectChanges();
      expect(shown()).toBeNull();
    });
  });

  describe('a typed IRI', () => {
    const IRI = 'https://w3id.org/example/theme/Genomics';

    beforeEach(() => setup((h) => h.freeIri.set(true)));

    it('is offered first, with an IRI badge, and Enter takes it', () => {
      expect(combobox().placeholder).toBe('Search or enter IRI');
      focus();
      type(IRI);
      const first = listbox().querySelector('[role="option"]');
      expect(first?.textContent).toContain(IRI);
      expect(first?.querySelector('.badge')?.textContent?.trim()).toBe('IRI');
      press('Enter');
      expect(host.values).toEqual([[IRI]]);
      expect(host.selected()).toEqual([{ key: IRI, label: IRI, free: true }]);
      expect(root().querySelector('.option-chip__source')?.textContent?.trim()).toBe('IRI');
    });

    it('is not offered for plain words or a key an option already holds', () => {
      focus();
      type('genomics');
      expect(listbox().querySelector('.option-picker__option--iri')).toBeNull();
      type(HEALTH.key);
      expect(listbox().querySelector('.option-picker__option--iri')).toBeNull();
    });

    it('can be edited again from its chip, and the next pick replaces it', () => {
      host.selected.set([HEALTH, { key: IRI, label: IRI, free: true }]);
      fixture.detectChanges();
      root().querySelector<HTMLButtonElement>('button.option-chip__text')?.click();
      fixture.detectChanges();
      expect(combobox().value).toBe(IRI);
      expect(root().querySelector('.option-chip--editing')).not.toBeNull();
      expect(shown()).toBeNull();

      type(`${IRI}2`);
      press('Enter');
      expect(host.values).toEqual([[HEALTH.key, `${IRI}2`]]);
    });
  });

  describe('browse', () => {
    const tree: TreeNode[] = [
      { option: HEALTH, children: [{ option: theme('HEAL-GEN', 'Genomics') }] },
      { option: SCIENCE, children: UNLOADED },
    ];

    beforeEach(() =>
      setup((h) => {
        h.mode.set('browse');
        h.options.set([]);
        h.tree.set(tree);
      }),
    );

    function browse(): HTMLButtonElement {
      return root().querySelector('.option-picker__browse') as HTMLButtonElement;
    }

    it('shows and hides the tree from its Browse button', () => {
      const panel = root().querySelector('.option-picker__browser') as HTMLElement;
      expect(browse().getAttribute('aria-expanded')).toBe('false');
      expect(browse().getAttribute('aria-controls')).toBe(panel.id);
      expect(panel.hidden).toBe(true);
      browse().click();
      fixture.detectChanges();
      expect(browse().getAttribute('aria-expanded')).toBe('true');
      expect(panel.hidden).toBe(false);
    });

    it('adds and removes a value chosen in the tree', () => {
      browse().click();
      fixture.detectChanges();
      const row = () => root().querySelector<HTMLElement>('[role="treeitem"]');
      row()?.click();
      fixture.detectChanges();
      expect(chips()).toEqual(['Health']);
      expect(row()?.getAttribute('aria-selected')).toBe('true');
      row()?.click();
      fixture.detectChanges();
      expect(host.values).toEqual([[HEALTH.key], []]);
    });

    it('passes on the request for an unloaded branch', () => {
      browse().click();
      fixture.detectChanges();
      const rows = root().querySelectorAll<HTMLElement>('[role="treeitem"]');
      rows[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
      expect(host.expanded).toEqual([SCIENCE.key]);
    });
  });

  it('can neither be typed in nor changed while disabled', () => {
    setup((h) => {
      h.disabled.set(true);
      h.selected.set([HEALTH]);
    });
    expect(combobox().disabled).toBe(true);
    expect(root().querySelector('.option-chip__remove')).toBeNull();
    focus();
    expect(shown()).toBeNull();
  });
});
