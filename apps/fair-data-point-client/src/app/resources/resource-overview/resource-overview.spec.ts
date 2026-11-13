import { TestBed } from '@angular/core/testing';
import type { ResourceView } from '@health-ri/shacl-form';
import { ResourceOverview } from './resource-overview';

function render(view: ResourceView): HTMLElement {
  const fixture = TestBed.createComponent(ResourceOverview);
  fixture.componentRef.setInput('view', view);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('ResourceOverview', () => {
  it('shows each row as a label and its values', () => {
    const element = render({
      types: [],
      rows: [
        {
          path: 'p',
          label: 'identifier',
          values: [
            { text: 'A-1', iri: null, details: [] },
            { text: 'A-2', iri: null, details: [] },
          ],
        },
      ],
    });

    expect(element.querySelector('dt')?.textContent).toBe('identifier');
    expect(element.querySelector('dd')?.textContent).toContain('A-1');
    expect(element.querySelector('dd')?.textContent).toContain('A-2');
  });

  it('links web addresses only, opening them without handing over the opener', () => {
    const element = render({
      types: [],
      rows: [
        {
          path: 'p',
          label: 'links',
          values: [
            { text: 'Web', iri: 'https://example.org/a', details: [] },
            { text: 'Mail', iri: 'mailto:a@example.org', details: [] },
            { text: 'Script', iri: 'javascript:alert(1)', details: [] },
          ],
        },
      ],
    });

    const links = element.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('href')).toBe('https://example.org/a');
    expect(links[0]?.getAttribute('rel')).toBe('noopener noreferrer');
    // The full address stays one hover away, since the text is only its readable name.
    expect(links[0]?.getAttribute('title')).toBe('https://example.org/a');
    expect(element.textContent).toContain('Script');
  });

  it('unfolds a nested node beneath its value', () => {
    const element = render({
      types: [],
      rows: [
        {
          path: 'contact',
          label: 'contact point',
          values: [
            {
              text: 'Data Office',
              iri: null,
              details: [
                {
                  path: 'email',
                  label: 'has email',
                  values: [{ text: 'data@example.org', iri: null, details: [] }],
                },
              ],
            },
          ],
        },
      ],
    });

    const nested = element.querySelector('dd dl');
    expect(nested?.querySelector('dt')?.textContent).toBe('has email');
    expect(nested?.textContent).toContain('data@example.org');
  });

  it('says so when there is nothing to show', () => {
    expect(render({ types: [], rows: [] }).textContent).toContain('no properties');
  });
});
