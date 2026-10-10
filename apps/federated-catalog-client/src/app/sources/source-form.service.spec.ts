import { TestBed } from '@angular/core/testing';
import type { Source } from './source.model';
import { SourceFormService } from './source-form.service';

describe('SourceFormService', () => {
  let service: SourceFormService;

  beforeEach(() => {
    service = TestBed.inject(SourceFormService);
  });

  it('starts from an active FAIR Data Point with nothing filled in', () => {
    expect(service.empty()).toEqual({
      label: '',
      kind: 'fdp',
      base_url: '',
      sparql_endpoint_url: '',
      active: true,
    });
  });

  it('fills the form from an existing source, leaving out what is not editable', () => {
    const source: Source = {
      id: 'abc',
      label: 'Alpha',
      kind: 'federated_catalog',
      base_url: 'https://alpha.example',
      sparql_endpoint_url: 'https://alpha.example/api/search/sparql',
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
      sparql_endpoint_url: 'https://alpha.example/api/search/sparql',
      active: false,
    });
  });

  it('suggests the SPARQL endpoint for a base URL, and nothing for a non-URL', () => {
    expect(service.suggestSparqlEndpoint('https://alpha.example')).toBe(
      'https://alpha.example/api/search/sparql',
    );
    expect(service.suggestSparqlEndpoint(' https://alpha.example:8443/fdp/ ')).toBe(
      'https://alpha.example:8443/fdp/api/search/sparql',
    );
    expect(service.suggestSparqlEndpoint('alpha')).toBe('');
  });

  it('keeps the endpoint following the base URL until it is given a value of its own', () => {
    let draft = service.empty();
    draft = service.withBaseUrl(draft, 'https://alpha.example');
    expect(draft.sparql_endpoint_url).toBe('https://alpha.example/api/search/sparql');

    draft = service.withBaseUrl(draft, 'https://beta.example');
    expect(draft.sparql_endpoint_url).toBe('https://beta.example/api/search/sparql');

    draft = { ...draft, sparql_endpoint_url: 'https://elsewhere.example/sparql' };
    draft = service.withBaseUrl(draft, 'https://gamma.example');
    expect(draft.sparql_endpoint_url).toBe('https://elsewhere.example/sparql');
  });

  it('trims the text fields it sends', () => {
    const payload = service.toPayload({
      label: ' Alpha ',
      kind: 'fdp',
      base_url: ' https://alpha.example ',
      sparql_endpoint_url: ' https://alpha.example/api/search/sparql ',
      active: true,
    });

    expect(payload.label).toBe('Alpha');
    expect(payload.base_url).toBe('https://alpha.example');
    expect(payload.sparql_endpoint_url).toBe('https://alpha.example/api/search/sparql');
  });
});
