import { fieldLabel, isAuditAction, isRecordKind } from './audit-log-labels';

describe('audit log labels', () => {
  it('shortens a field IRI to its last part', () => {
    expect(fieldLabel('http://purl.org/dc/terms/title')).toBe('title');
    expect(fieldLabel('http://www.w3.org/ns/dcat#keyword')).toBe('keyword');
    expect(fieldLabel('label')).toBe('label');
  });

  it('knows which actions and kinds the log has', () => {
    expect(isAuditAction('resource_updated')).toBe(true);
    expect(isAuditAction('toString')).toBe(false);
    expect(isRecordKind('schema')).toBe(true);
    expect(isRecordKind('planet')).toBe(false);
  });
});
