import type { SchemaValidationResult } from './resource.model';
import { isSchemaValidationResults, linksDroppedBy, resultToShow } from './validation-report.model';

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

describe('resultToShow', () => {
  it('shows the result for the schema the form was built from', () => {
    const results = [result('a', false), result('b', true)];
    expect(resultToShow(results, 'b')?.schema_id).toBe('b');
  });

  it('falls back to the first result that needs attention', () => {
    const results = [result('a', true), result('b', false)];
    expect(resultToShow(results, 'other')?.schema_id).toBe('b');
  });

  it('falls back to the first result when every one conforms', () => {
    expect(resultToShow([result('a', true), result('b', true)], undefined)?.schema_id).toBe('a');
  });

  it('has nothing to show for no results', () => {
    expect(resultToShow([], 'a')).toBeUndefined();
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
