import type { PropertyShape } from './property-shape';
import { deriveWidget, isMultiple } from './widget';

const XSD = 'http://www.w3.org/2001/XMLSchema#';

function shapeOf(overrides: Partial<PropertyShape>): PropertyShape {
  return {
    path: 'urn:test:path',
    name: null,
    datatype: null,
    nodeKind: null,
    in: null,
    minCount: null,
    maxCount: null,
    order: null,
    editor: null,
    ...overrides,
  };
}

describe('deriveWidget', () => {
  it('uses a recognized dash:editor hint over the fallback chain', () => {
    expect(deriveWidget(shapeOf({ editor: 'TextAreaEditor', datatype: `${XSD}string` }))).toBe(
      'textarea',
    );
    expect(deriveWidget(shapeOf({ editor: 'URIEditor' }))).toBe('uri');
    expect(deriveWidget(shapeOf({ editor: 'DateTimePickerEditor' }))).toBe('date');
    expect(deriveWidget(shapeOf({ editor: 'EnumSelectEditor' }))).toBe('select');
    expect(deriveWidget(shapeOf({ editor: 'TextFieldEditor' }))).toBe('text');
  });

  it('maps BlankNodeEditor to text in this version (sub-forms deferred)', () => {
    expect(deriveWidget(shapeOf({ editor: 'BlankNodeEditor' }))).toBe('text');
  });

  it('falls back to the constraint chain for an unrecognized or absent editor hint', () => {
    expect(deriveWidget(shapeOf({ editor: 'SomeFutureEditor', in: ['a', 'b'] }))).toBe('select');
    expect(deriveWidget(shapeOf({ in: ['a', 'b'] }))).toBe('select');
  });

  it('derives boolean from xsd:boolean', () => {
    expect(deriveWidget(shapeOf({ datatype: `${XSD}boolean` }))).toBe('boolean');
  });

  it('derives date from xsd:date and xsd:dateTime', () => {
    expect(deriveWidget(shapeOf({ datatype: `${XSD}date` }))).toBe('date');
    expect(deriveWidget(shapeOf({ datatype: `${XSD}dateTime` }))).toBe('date');
  });

  it('derives text from any other datatype', () => {
    expect(deriveWidget(shapeOf({ datatype: `${XSD}string` }))).toBe('text');
    expect(deriveWidget(shapeOf({ datatype: `${XSD}integer` }))).toBe('text');
  });

  it('derives uri from a bare sh:nodeKind sh:IRI', () => {
    expect(deriveWidget(shapeOf({ nodeKind: 'IRI' }))).toBe('uri');
  });

  it('enters a blank-node-or-IRI value, or an instance of a class, as a web address', () => {
    expect(deriveWidget(shapeOf({ nodeKind: 'BlankNodeOrIRI' }))).toBe('uri');
    expect(deriveWidget(shapeOf({ class: 'http://www.w3.org/2004/02/skos/core#Concept' }))).toBe(
      'uri',
    );
  });

  it('falls back to text when nothing else matches (e.g. sh:node only)', () => {
    expect(deriveWidget(shapeOf({}))).toBe('text');
  });
});

describe('isMultiple', () => {
  it('is true when maxCount is absent', () => {
    expect(isMultiple(shapeOf({ maxCount: null }))).toBe(true);
  });

  it('is true when maxCount is greater than 1', () => {
    expect(isMultiple(shapeOf({ maxCount: 2 }))).toBe(true);
  });

  it('is false when maxCount is 1', () => {
    expect(isMultiple(shapeOf({ maxCount: 1 }))).toBe(false);
  });
});
