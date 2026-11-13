import { TestBed } from '@angular/core/testing';
import type { ResourceViolation } from './validation-report.model';
import { ViolationTextService } from './violation-text.service';

function violation(message: string | null): ResourceViolation {
  return { focus_node: 'urn:x', result_path: 'urn:p', message };
}

describe('ViolationTextService', () => {
  const service = TestBed.inject(ViolationTextService);
  const say = (message: string | null) => service.describe(violation(message), 'Title');

  it.each([
    ['MinCount(1) not satisfied', 'Title is required: add a value.'],
    ['MinCount(2) not satisfied', 'Title needs at least 2 values.'],
    ['MaxCount(1) not satisfied', 'Title takes at most one value: remove the extra ones.'],
    [
      'Expected Datatype: <http://www.w3.org/2001/XMLSchema#integer>',
      'Title must be a whole number.',
    ],
    [
      'Expected Datatype: <http://www.w3.org/2001/XMLSchema#date>',
      'Title must be a date, written year-month-day.',
    ],
    [
      'Expected Datatype: <http://example.org/vocab#Weight>',
      'Title must be a value of type Weight.',
    ],
    [
      'NodeKind constraint not satisfied. Expected node kind: Iri',
      'Title must be a web address, starting with https://.',
    ],
    [
      'In constraint not satisfied. Expected one of [Literal{...}]',
      'Title must be one of the offered choices.',
    ],
    ['Pattern(^[A-Z]+$) not satisfied', 'Title is not in the expected format.'],
    ['MinLength(5) not satisfied', 'Title must be at least 5 characters long.'],
    ['MaxLength(9) not satisfied', 'Title must be at most 9 characters long.'],
    ['MinInclusive("10"^^xsd:integer) not satisfied', 'Title must be at least 10.'],
    ['MaxExclusive("3"^^xsd:integer) not satisfied', 'Title must be less than 3.'],
    [
      'Class constraint not satisfied for class urn:m:Agent',
      'Title must refer to a record of type Agent.',
    ],
  ])('puts "%s" in plain words', (message, expected) => {
    expect(say(message)).toBe(expected);
  });

  it('names a field from its property IRI when the schema gives no name', () => {
    expect(service.fieldName('http://www.w3.org/ns/dcat#contactPoint')).toBe('Contact point');
    expect(service.fieldName('urn:e2e:has_code')).toBe('Has code');
    expect(service.fieldName(null)).toBe('This record');
  });

  it('shows a message it does not know as it came, after the field name', () => {
    expect(say('Something new happened')).toBe('Title: Something new happened');
  });

  it('still says something when the validator gave no message', () => {
    expect(say(null)).toBe('Title does not meet the schema.');
  });
});
