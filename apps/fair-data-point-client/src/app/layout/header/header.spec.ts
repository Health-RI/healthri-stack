import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import Keycloak from 'keycloak-js';
import { environment } from '../../../environments/environment';
import { Header } from './header';

describe('Header', () => {
  let httpMock: HttpTestingController;

  async function setup(authenticated: boolean): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [Header],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: Keycloak,
          useValue: { authenticated, login: jest.fn(), logout: jest.fn() },
        },
      ],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  }

  afterEach(() => {
    httpMock.verify();
  });

  it('shows a login button and skips /me when not authenticated', async () => {
    await setup(false);
    const fixture = TestBed.createComponent(Header);
    fixture.detectChanges();
    await fixture.whenStable();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Log in');
    expect(compiled.textContent).not.toContain('Log out');
  });

  it('fetches and shows the current user when authenticated', async () => {
    await setup(true);
    const fixture = TestBed.createComponent(Header);
    fixture.detectChanges();

    httpMock.expectOne(`${environment.apiBaseUrl}/api/me`).flush({
      sub: 'abc-123',
      preferred_username: 'testuser',
      email: 'testuser@example.org',
      roles: ['user'],
    });

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('testuser');
    expect(compiled.textContent).toContain('Log out');
  });

  async function signedInAs(roles: string[]): Promise<HTMLElement> {
    await setup(true);
    const fixture = TestBed.createComponent(Header);
    fixture.detectChanges();
    httpMock
      .expectOne(`${environment.apiBaseUrl}/api/me`)
      .flush({ sub: 'abc-123', preferred_username: 'someone', roles });
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('shows the audit log link to an admin', async () => {
    const compiled = await signedInAs(['admin']);
    const link = compiled.querySelector('a[href="/admin/audit-log"]');
    expect(link?.textContent?.trim()).toBe('Audit log');
  });

  it('does not show the audit log link to anyone else', async () => {
    const compiled = await signedInAs(['schema-curator']);
    expect(compiled.querySelector('a[href="/admin/audit-log"]')).toBeNull();
  });
});
