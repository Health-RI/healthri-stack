import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ConfigService } from '../../core/config.service';
import type { Me } from '../../core/me.model';
import type { Source } from '../source.model';
import { SourceList } from './source-list';

const source = (overrides: Partial<Source> = {}): Source => ({
  id: 'abc',
  label: 'Alpha',
  kind: 'metadata_point',
  base_url: 'https://alpha.example',
  endpoint_url: 'https://alpha.example/api/search/sparql',
  active: true,
  last_health_check_at: null,
  last_health_status: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  ...overrides,
});

describe('SourceList', () => {
  let httpMock: HttpTestingController;
  let apiBase: string;

  async function render(roles: string[]): Promise<ComponentFixture<SourceList>> {
    await TestBed.configureTestingModule({
      imports: [SourceList],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
    apiBase = TestBed.inject(ConfigService).apiBaseUrl;

    const fixture = TestBed.createComponent(SourceList);
    fixture.detectChanges();
    const me: Me = { sub: 's', preferred_username: 'someone', email: null, roles };
    httpMock.expectOne(`${apiBase}/api/me`).flush(me);
    await Promise.resolve();
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => {
    httpMock.verify();
  });

  it('tells someone without the admin role they cannot manage sources, and asks for none', async () => {
    const fixture = await render(['user']);

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Managing sources needs the admin role.',
    );
    httpMock.expectNone(`${apiBase}/api/sources`);
  });

  it("lists an admin's sources with their kind and health", async () => {
    const fixture = await render(['admin']);

    httpMock
      .expectOne(`${apiBase}/api/sources`)
      .flush([
        source({ last_health_status: 'failed' }),
        source({ id: 'def', label: 'Nested', kind: 'federated_catalog', active: false }),
      ]);
    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent;
    expect(text).toContain('Alpha');
    expect(text).toContain('Metadata Point');
    expect(text).toContain('Unreachable');
    expect(text).toContain('Nested');
    expect(text).toContain('Federated catalog');
    expect(text).toContain('inactive');
    expect(text).toContain('Not checked');
  });

  it('checks one source and reloads the list', async () => {
    const fixture = await render(['admin']);
    httpMock.expectOne(`${apiBase}/api/sources`).flush([source()]);
    await fixture.whenStable();
    fixture.detectChanges();

    const check = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
    ).find((button) => button.textContent.trim() === 'Check');
    check?.click();

    httpMock
      .expectOne(`${apiBase}/api/sources/abc/health-check`)
      .flush(source({ last_health_status: 'healthy' }));
    await Promise.resolve();
    fixture.detectChanges();

    httpMock.expectOne(`${apiBase}/api/sources`).flush([source({ last_health_status: 'healthy' })]);
    await fixture.whenStable();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Healthy');
  });
});
