import { isSchemaValidationResults } from './validation-report.model';

describe('isSchemaValidationResults', () => {
  it('accepts a genuine schema validation result list', () => {
    expect(
      isSchemaValidationResults([
        {
          schema_id: 'urn:schema:1',
          conforms: false,
          report: {
            conforms: false,
            violations: [{ focus_node: 'urn:x', result_path: null, message: 'required' }],
          },
        },
      ]),
    ).toBe(true);
  });

  it('accepts an empty list', () => {
    expect(isSchemaValidationResults([])).toBe(true);
  });

  it('rejects a plain error message body', () => {
    expect(isSchemaValidationResults({ error: 'unauthorized' })).toBe(false);
  });

  it('rejects non-arrays', () => {
    expect(isSchemaValidationResults('boom')).toBe(false);
    expect(isSchemaValidationResults(null)).toBe(false);
    expect(isSchemaValidationResults(undefined)).toBe(false);
  });

  it('rejects an array of entries missing the expected fields', () => {
    expect(isSchemaValidationResults([{ conforms: false }])).toBe(false);
  });
});
