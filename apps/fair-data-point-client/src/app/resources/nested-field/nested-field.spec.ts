import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { NestedEntry, NestedShape, PropertyShape } from '@health-ri/shacl-form';
import { NestedField } from './nested-field';

const NAME = 'http://xmlns.com/foaf/0.1/name';
const HOMEPAGE = 'http://xmlns.com/foaf/0.1/homepage';

function shapeOf(overrides: Partial<PropertyShape>): PropertyShape {
  return {
    path: 'http://purl.org/dc/terms/publisher',
    name: 'publisher',
    datatype: null,
    nodeKind: null,
    in: null,
    minCount: 1,
    maxCount: 1,
    order: null,
    editor: null,
    ...overrides,
  };
}

const AGENT: NestedShape = {
  typeIri: 'http://xmlns.com/foaf/0.1/Agent',
  shapes: [
    shapeOf({ path: NAME, name: 'name', minCount: 1 }),
    shapeOf({ path: HOMEPAGE, name: 'homepage', minCount: null, nodeKind: 'IRI' }),
  ],
};

function render(
  entries: readonly NestedEntry[],
  shape: Partial<PropertyShape> = {},
): ComponentFixture<NestedField> {
  const fixture = TestBed.createComponent(NestedField);
  fixture.componentRef.setInput('shape', shapeOf(shape));
  fixture.componentRef.setInput('nested', AGENT);
  fixture.componentRef.setInput('entries', entries);
  fixture.detectChanges();
  return fixture;
}

function type(input: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

describe('NestedField', () => {
  it("offers an empty record's required fields, with the rest folded away", () => {
    const element = render([]).nativeElement as HTMLElement;

    expect(element.querySelector('legend')?.textContent?.trim()).toBe('publisher');
    const details = element.querySelector('details');
    expect(details?.open).toBe(false);
    expect(details?.querySelector('summary')?.textContent).toContain('More about this publisher');
    expect(details?.textContent).toContain('homepage');
    expect(details?.textContent).toContain('persistent web address');
  });

  it('starts a record from what is typed into its fields', () => {
    const fixture = render([]);
    const name = (fixture.nativeElement as HTMLElement).querySelector(
      '.nested-field__record > fdp-property-field input',
    ) as HTMLInputElement;

    type(name, 'UMC Biobank');

    expect(fixture.componentInstance.entries()).toEqual([
      { origin: null, iri: '', values: { [NAME]: ['UMC Biobank'] } },
    ]);
  });

  it("keeps a stored record's position and records its web address", () => {
    const fixture = render([{ origin: 0, iri: '', values: { [NAME]: ['Org'] } }]);
    const address = (fixture.nativeElement as HTMLElement).querySelector(
      'input[type="url"][id$="-address-0"]',
    ) as HTMLInputElement;

    type(address, 'https://ror.org/x');

    expect(fixture.componentInstance.entries()).toEqual([
      { origin: 0, iri: 'https://ror.org/x', values: { [NAME]: ['Org'] } },
    ]);
  });

  it('opens the folded fields of a record that has something in them', () => {
    const element = render([{ origin: 0, iri: 'https://ror.org/x', values: {} }])
      .nativeElement as HTMLElement;

    expect(element.querySelector('details')?.open).toBe(true);
  });

  it('adds and removes records of a property that takes several', () => {
    const fixture = render([{ origin: 0, iri: '', values: { [NAME]: ['A'] } }], {
      maxCount: null,
    });
    const element = fixture.nativeElement as HTMLElement;
    const button = (text: string): HTMLButtonElement =>
      Array.from(element.querySelectorAll('button')).find((candidate) =>
        candidate.textContent?.includes(text),
      ) as HTMLButtonElement;

    button('Add another publisher').click();
    expect(fixture.componentInstance.entries()).toHaveLength(2);

    fixture.detectChanges();
    button('Remove this publisher').click();
    expect(fixture.componentInstance.entries()).toEqual([{ origin: null, iri: '', values: {} }]);
  });

  it('asks for the web address first, and required, when the value must be one', () => {
    const element = render([], { nodeKind: 'IRI' }).nativeElement as HTMLElement;
    const record = element.querySelector('.nested-field__record') as HTMLElement;

    const address = record.querySelector('input[type="url"]') as HTMLInputElement;
    expect(address.getAttribute('aria-required')).toBe('true');
    expect(record.querySelector('label')?.textContent?.trim()).toBe('Web address');
    // Not folded away with the optional fields.
    expect(address.closest('details')).toBeNull();
  });

  it('lists the violations about the property itself', () => {
    const fixture = TestBed.createComponent(NestedField);
    fixture.componentRef.setInput('shape', shapeOf({}));
    fixture.componentRef.setInput('nested', AGENT);
    fixture.componentRef.setInput('entries', []);
    fixture.componentRef.setInput('violations', [
      { focus_node: 'urn:x', result_path: shapeOf({}).path, message: 'publisher is required' },
    ]);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('fieldset')?.getAttribute('aria-describedby')).toMatch(/-errors$/);
    expect(element.textContent).toContain('publisher is required');
  });
});
