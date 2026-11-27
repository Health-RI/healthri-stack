import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { testConfig } from '../../../testing/test-config';
import { CREATE_MODE_PARAM, CreateMode } from './create-mode';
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
