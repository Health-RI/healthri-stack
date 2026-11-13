import { TestBed } from '@angular/core/testing';
import type { ResourceView } from '@health-ri/shacl-form';
import { KeyFactsPanel } from './key-facts-panel';

const LICENSE = 'http://purl.org/dc/terms/license';

const render = (view: ResourceView): HTMLElement => {
  const fixture = TestBed.createComponent(KeyFactsPanel);
  fixture.componentRef.setInput('view', view);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
};

describe('KeyFactsPanel', () => {
  it('says "Not stated" for licence and access when the record gives neither', () => {
    const element = render({ types: [], rows: [] });

    expect(element.querySelector('h2')?.textContent).toBe('Key facts');
    expect(Array.from(element.querySelectorAll('dt'), (term) => term.textContent)).toEqual([
      'Licence',
      'Access',
    ]);
    expect(element.querySelectorAll('.key-facts__missing')).toHaveLength(2);
    expect(element.textContent).toContain('Not stated');
  });

  it('links a web address, with the full address behind it, and shows other values as text', () => {
    const element = render({
      types: [],
      rows: [
        {
          path: LICENSE,
          label: 'license',
          values: [
            {
              text: 'CC-BY-4.0',
              iri: 'https://creativecommons.org/licenses/by/4.0/',
              details: [],
              nested: false,
            },
          ],
        },
        {
          path: 'http://purl.org/dc/terms/publisher',
          label: 'publisher',
          values: [{ text: 'Health-RI', iri: 'urn:org:health-ri', details: [], nested: false }],
        },
      ],
    });

    const link = element.querySelector('a');
    expect(link?.textContent).toBe('CC-BY-4.0');
    expect(link?.getAttribute('href')).toBe('https://creativecommons.org/licenses/by/4.0/');
    expect(link?.getAttribute('title')).toBe('https://creativecommons.org/licenses/by/4.0/');
    // An address that is not a web address is not made a link.
    expect(element.querySelectorAll('a')).toHaveLength(1);
    expect(element.textContent).toContain('Health-RI');
  });
});
