import { TestBed } from '@angular/core/testing';
import type { Source } from './source.model';
import { SourceFormService } from './source-form.service';

describe('SourceFormService', () => {
  let service: SourceFormService;

  beforeEach(() => {
    service = TestBed.inject(SourceFormService);
  });

  it('starts from an active Metadata Point with nothing filled in', () => {
    expect(service.empty()).toEqual({
      label: '',
      kind: 'metadata_point',
      base_url: '',
      endpoint_url: '',
      active: true,
    });
  });

  it('fills the form from an existing source, leaving out what is not editable', () => {
    const source: Source = {
      id: 'abc',
      label: 'Alpha',
      kind: 'federated_catalog',
      base_url: 'https://alpha.example',
      endpoint_url: 'https://alpha.example/api/search/sparql',
      active: false,
      last_health_check_at: null,
      last_health_status: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };

    expect(service.fromSource(source)).toEqual({
      label: 'Alpha',
      kind: 'federated_catalog',
      base_url: 'https://alpha.example',
      endpoint_url: 'https://alpha.example/api/search/sparql',
      active: false,
    });
  });

  it('suggests the endpoint a node serves, which depends on its kind, and nothing for a non-URL', () => {
    expect(service.suggestEndpoint('https://alpha.example', 'metadata_point')).toBe(
      'https://alpha.example/api/search/sparql',
    );
    expect(
      service.suggestEndpoint(' https://alpha.example:8443/metadata-point/ ', 'metadata_point'),
    ).toBe('https://alpha.example:8443/metadata-point/api/search/sparql');
    expect(service.suggestEndpoint('https://nested.example', 'federated_catalog')).toBe(
      'https://nested.example/api/federation/search',
    );
    expect(service.suggestEndpoint('alpha', 'metadata_point')).toBe('');
  });

  it('keeps the endpoint following the base URL and kind until it is given a value of its own', () => {
    let draft = service.empty();
    draft = service.withBaseUrl(draft, 'https://alpha.example');
    expect(draft.endpoint_url).toBe('https://alpha.example/api/search/sparql');

    draft = service.withBaseUrl(draft, 'https://beta.example');
    expect(draft.endpoint_url).toBe('https://beta.example/api/search/sparql');

    draft = service.withKind(draft, 'federated_catalog');
    expect(draft.kind).toBe('federated_catalog');
    expect(draft.endpoint_url).toBe('https://beta.example/api/federation/search');

    draft = { ...draft, endpoint_url: 'https://elsewhere.example/search' };
    draft = service.withBaseUrl(draft, 'https://gamma.example');
    draft = service.withKind(draft, 'metadata_point');
    expect(draft.endpoint_url).toBe('https://elsewhere.example/search');
  });

  it('trims the text fields it sends', () => {
    const payload = service.toPayload({
      label: ' Alpha ',
      kind: 'metadata_point',
      base_url: ' https://alpha.example ',
      endpoint_url: ' https://alpha.example/api/search/sparql ',
      active: true,
    });

    expect(payload.label).toBe('Alpha');
    expect(payload.base_url).toBe('https://alpha.example');
    expect(payload.endpoint_url).toBe('https://alpha.example/api/search/sparql');
  });
});
