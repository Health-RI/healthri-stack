import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { testConfig } from '../../../testing/test-config';
import { NotFound } from '../../shared/not-found/not-found';
import type { ImportPlan } from '../resource-import/resource-import.model';
import { ResourceImportService } from '../resource-import/resource-import.service';
import { CREATE_MODE_PARAM, CreateMode, IMPORT_HANDOVER_STATE } from './create-mode';
import { ResourceCreate } from './resource-create';

const schemasUrl = `${testConfig.apiBaseUrl}/api/metadata-schemas`;
const TICK = 0;

describe('ResourceCreate', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<ResourceCreate>>;
  let httpMock: HttpTestingController;

  const element = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const panel = (mode: string): HTMLElement =>
    element().querySelector<HTMLElement>(`[aria-labelledby="create-${mode}"]`) as HTMLElement;
  const tab = (label: string): HTMLButtonElement =>
    Array.from(element().querySelectorAll<HTMLButtonElement>('[role=tab]')).find(
      (candidate) => candidate.textContent.trim() === label,
    ) as HTMLButtonElement;

  async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, TICK));
    fixture.detectChanges();
  }

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ResourceCreate);
    fixture.detectChanges();
    await settle();
    // The form's schema picker asks for a first page of schemas.
    for (const request of httpMock.match((candidate) => candidate.url === schemasUrl)) {
      request.flush({ items: [], total: 0, page: 1, page_size: 10 });
    }
    await settle();
  });

  it('names the page once, with the form and the import as its two ways in', () => {
    expect(element().querySelectorAll('h1')).toHaveLength(1);
    expect(element().querySelector('h1')?.textContent).toBe('New resource');
    expect(tab('Fill in a form')).toBeTruthy();
    expect(tab('Import a file')).toBeTruthy();
  });

  it('shows the form unless the import is asked for', () => {
    expect(tab('Fill in a form').getAttribute('aria-selected')).toBe('true');
    expect(panel(CreateMode.form).hidden).toBe(false);
    expect(panel(CreateMode.import).hidden).toBe(true);
  });

  it('shows the import for ?mode=import, with both panels still in the page', async () => {
    fixture.componentRef.setInput('mode', CreateMode.import);
    fixture.detectChanges();

    expect(tab('Import a file').getAttribute('aria-selected')).toBe('true');
    expect(panel(CreateMode.import).hidden).toBe(false);
    expect(panel(CreateMode.form).hidden).toBe(true);
    expect(panel(CreateMode.import).textContent).toContain('Choose a Turtle file');
    expect(panel(CreateMode.form).querySelector('fdp-resource-editor')).not.toBeNull();
  });

  it('puts the chosen way in the address, keeping the rest of it', () => {
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    tab('Import a file').click();

    expect(navigate).toHaveBeenCalledWith([], {
      queryParams: { [CREATE_MODE_PARAM]: CreateMode.import },
      queryParamsHandling: 'merge',
    });
  });

  it('does not repeat the heading inside the form', () => {
    expect(panel(CreateMode.form).querySelector('h1')).toBeNull();
    expect(panel(CreateMode.import).querySelector('h1')).toBeNull();
  });
});

/**
 * Whether the import keeps what the person had depends on how they arrive, and that is only known
 * during the navigation itself. These use the real router and a real back navigation: faking
 * `currentNavigation()` is what hid, once, that reading it in `ngOnInit` always finds nothing.
 */
describe('ResourceCreate arriving at the page', () => {
  let harness: RouterTestingHarness;
  let service: ResourceImportService;
  let httpMock: HttpTestingController;
  let location: Location;
  let router: Router;

  const PLAN: ImportPlan = { records: [], unused_parts: [] };

  async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, TICK));
    for (const request of httpMock.match((candidate) => candidate.url === schemasUrl)) {
      request.flush({ items: [], total: 0, page: 1, page_size: 10 });
    }
  }

  /** The person reads a file, so the import is at its review step. */
  async function readAFile(): Promise<void> {
    const reading = service.readTurtle('ex:a ex:b ex:c .', 'kept.ttl');
    httpMock.expectOne(`${testConfig.apiBaseUrl}/api/resources/import/preview`).flush(PLAN);
    await reading;
  }

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideLocationMocks(),
        provideRouter(
          [
            { path: 'resources/create', component: ResourceCreate },
            { path: 'elsewhere', component: NotFound },
          ],
          withComponentInputBinding(),
        ),
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    service = TestBed.inject(ResourceImportService);
    location = TestBed.inject(Location);
    router = TestBed.inject(Router);
    // The harness navigates by hand; this is what makes the router hear the back button.
    router.setUpLocationChangeListener();
    harness = await RouterTestingHarness.create();
  });

  it('starts the import over on a fresh visit', async () => {
    await readAFile();

    await harness.navigateByUrl('/resources/create');
    await settle();

    expect(service.step()).toBe('file');
    expect(service.plan()).toBeNull();
  });

  it('keeps what was read when the person comes back with the back button', async () => {
    await harness.navigateByUrl('/resources/create');
    await settle();
    await readAFile();
    await harness.navigateByUrl('/elsewhere');

    location.back();
    await harness.fixture.whenStable();
    await settle();

    expect(router.url).toBe('/resources/create');
    expect(service.step()).toBe('review');
    expect(service.fileName()).toBe('kept.ttl');
  });

  it('keeps what the form has just read when it hands the text over', async () => {
    await harness.navigateByUrl('/elsewhere');
    await readAFile();

    await router.navigate(['/resources/create'], {
      queryParams: { [CREATE_MODE_PARAM]: CreateMode.import },
      state: { [IMPORT_HANDOVER_STATE]: true },
    });
    await settle();

    expect(service.step()).toBe('review');
  });

  it('knows the navigation while the page is being created', async () => {
    const seen: (string | undefined)[] = [];
    jest.spyOn(TestBed.inject(ResourceImportService), 'reset').mockImplementation(() => {
      seen.push(router.currentNavigation()?.trigger);
    });

    await harness.navigateByUrl('/resources/create');
    await settle();

    expect(seen).toEqual(['imperative']);
  });
});
