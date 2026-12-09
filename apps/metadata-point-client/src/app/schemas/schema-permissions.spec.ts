import Keycloak from 'keycloak-js';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { Me } from '../core/me.model';
import { SchemaPermissions, mayChangeSchemas } from './schema-permissions';

const me = (roles: string[]): Me =>
  ({ sub: 'someone', roles, preferred_username: 'someone' }) as Me;

describe('who may change schemas', () => {
  it('lets a curator and an admin', () => {
    expect(mayChangeSchemas(me(['schema-curator']))).toBe(true);
    expect(mayChangeSchemas(me(['admin']))).toBe(true);
  });

  it('does not let anyone else, or anyone not yet known', () => {
    expect(mayChangeSchemas(me([]))).toBe(false);
    expect(mayChangeSchemas(me(['something-else']))).toBe(false);
    expect(mayChangeSchemas(undefined)).toBe(false);
  });
});

describe('SchemaPermissions', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        // Signed in: who the person is comes from `GET /me`, which these specs answer.
        { provide: Keycloak, useValue: { authenticated: true } },
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
  });

  it('is false until the signed-in person is known, then follows their roles', async () => {
    const permissions = TestBed.inject(SchemaPermissions);
    const http = TestBed.inject(HttpTestingController);
    expect(permissions.canChange()).toBe(false);

    TestBed.tick();
    await new Promise((resolve) => setTimeout(resolve));
    http.expectOne((request) => request.url.endsWith('/api/me')).flush(me(['schema-curator']));
    await Promise.resolve();
    TestBed.tick();

    expect(permissions.canChange()).toBe(true);
  });
});
