import { isValidationReport } from './validation-report.model';

describe('isValidationReport', () => {
  it('accepts a genuine validation report', () => {
    expect(
      isValidationReport({
        conforms: false,
        violations: [{ focus_node: 'urn:x', result_path: null, message: 'required' }],
      }),
    ).toBe(true);
  });

  it('rejects a plain error message body', () => {
    expect(isValidationReport({ error: 'unauthorized' })).toBe(false);
  });

  it('rejects non-objects', () => {
    expect(isValidationReport('boom')).toBe(false);
    expect(isValidationReport(null)).toBe(false);
    expect(isValidationReport(undefined)).toBe(false);
  });

  it('rejects an object with a violations field that is not an array', () => {
    expect(isValidationReport({ conforms: false, violations: 'not-an-array' })).toBe(false);
  });
});
