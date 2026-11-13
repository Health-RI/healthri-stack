import { TestBed } from '@angular/core/testing';
import {
  OWN_RESOURCE_OWNER,
  ResourceDisplayService,
  UNKNOWN_OWNER,
  UNTITLED_RESOURCE,
} from './resource-display.service';

describe('ResourceDisplayService', () => {
  let service: ResourceDisplayService;

  beforeEach(() => {
    service = TestBed.inject(ResourceDisplayService);
  });

  it('titles a resource by its title, or says it is untitled', () => {
    expect(service.title({ title: 'Cohort' })).toBe('Cohort');
    expect(service.title({ title: null })).toBe(UNTITLED_RESOURCE);
    expect(service.title({})).toBe(UNTITLED_RESOURCE);
  });

  it('reads type IRIs as plain names', () => {
    expect(
      service.typeLabels({
        types: [
          'http://www.w3.org/ns/dcat#Dataset',
          'http://www.w3.org/ns/dcat#DataService',
          'http://xmlns.com/foaf/0.1/Agent',
        ],
      }),
    ).toEqual(['Dataset', 'Data service', 'Agent']);
  });

  describe('typeLabelsAmong', () => {
    it('uses the plain name when it is unique among the types', () => {
      const labels = service.typeLabelsAmong([
        'http://www.w3.org/ns/dcat#Dataset',
        'http://xmlns.com/foaf/0.1/Agent',
      ]);
      expect(labels.get('http://www.w3.org/ns/dcat#Dataset')).toBe('Dataset');
      expect(labels.get('http://xmlns.com/foaf/0.1/Agent')).toBe('Agent');
    });

    it('keeps the vocabulary in front of names that would read the same', () => {
      const labels = service.typeLabelsAmong([
        'http://www.w3.org/ns/dcat#Dataset',
        'http://schema.org/Dataset',
        'http://xmlns.com/foaf/0.1/Agent',
      ]);
      expect(labels.get('http://www.w3.org/ns/dcat#Dataset')).toBe('dcat#Dataset');
      expect(labels.get('http://schema.org/Dataset')).toBe('Dataset');
      expect(labels.get('http://xmlns.com/foaf/0.1/Agent')).toBe('Agent');
    });
  });

  describe('ownerLabel', () => {
    const resource = { owner_subject: 'sub-1', owner_name: 'alice' };

    it('says "You" for the current user, whatever name is stored', () => {
      expect(service.ownerLabel(resource, { sub: 'sub-1' })).toBe(OWN_RESOURCE_OWNER);
    });

    it("shows another owner's stored name", () => {
      expect(service.ownerLabel(resource, { sub: 'sub-2' })).toBe('alice');
    });

    it('does not claim ownership before the current user is known', () => {
      expect(service.ownerLabel(resource, undefined)).toBe('alice');
    });

    it('is unknown for an owner whose name was never stored', () => {
      expect(service.ownerLabel({ owner_subject: 'sub-1', owner_name: null }, undefined)).toBe(
        UNKNOWN_OWNER,
      );
    });
  });

  describe('highlight', () => {
    it('flags each case-insensitive match and keeps the original casing', () => {
      expect(service.highlight('COVID-19 and covid', 'covid')).toEqual([
        { text: 'COVID', match: true },
        { text: '-19 and ', match: false },
        { text: 'covid', match: true },
      ]);
    });

    it('returns the whole text unmatched for an empty or absent term', () => {
      expect(service.highlight('Cohort', '  ')).toEqual([{ text: 'Cohort', match: false }]);
    });

    it('treats the term literally, not as a pattern', () => {
      expect(service.highlight('a.b axb', 'a.b')).toEqual([
        { text: 'a.b', match: true },
        { text: ' axb', match: false },
      ]);
    });
  });
});
