import type { SchemaValidationResult } from './resource.model';
import {
  combinedReport,
  isSchemaValidationResults,
  linksDroppedBy,
} from './validation-report.model';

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

function result(schemaId: string, conforms: boolean): SchemaValidationResult {
  return { schema_id: schemaId, conforms, report: { conforms, violations: [] } };
}

describe('combinedReport', () => {
  const titleMissing = { focus_node: 'urn:x', result_path: 'urn:title', message: 'required' };
  const failing = (schemaId: string, violations = [titleMissing]): SchemaValidationResult => ({
    schema_id: schemaId,
    conforms: false,
    report: { conforms: false, violations },
  });

  it('matches only when every schema matches', () => {
    expect(combinedReport([result('a', true), result('b', true)])?.conforms).toBe(true);
    expect(combinedReport([result('a', true), failing('b')])?.conforms).toBe(false);
  });

  it('lists a problem two schemas both report once', () => {
    const themeUntyped = { focus_node: 'urn:x', result_path: 'urn:theme', message: 'class' };
    const report = combinedReport([failing('a'), failing('b', [titleMissing, themeUntyped])]);
    expect(report?.violations).toEqual([titleMissing, themeUntyped]);
  });

  it('has nothing to show for no results', () => {
    expect(combinedReport([])).toBeNull();
  });
});

describe('linksDroppedBy', () => {
  const links = [
    { schema_id: 'a', label: 'A' },
    { schema_id: 'b', label: 'B' },
  ];

  it('names the links to schemas the content no longer matches', () => {
    expect(linksDroppedBy([result('a', false), result('b', true)], links)).toEqual([links[0]]);
  });

  it('drops nothing when the content still matches every linked schema', () => {
    expect(linksDroppedBy([result('a', true), result('b', true)], links)).toEqual([]);
  });
});
