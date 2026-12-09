import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import Keycloak from 'keycloak-js';
import { testConfig } from '../../testing/test-config';
import { Home } from './home';

const aboutUrl = `${testConfig.apiBaseUrl}/api/about`;
const summaryUrl = `${testConfig.apiBaseUrl}/api/summary`;
const meUrl = `${testConfig.apiBaseUrl}/api/me`;

const DATASET = 'http://www.w3.org/ns/dcat#Dataset';

describe('Home', () => {
  let httpMock: HttpTestingController;

  const setup = (authenticated: boolean) => {
    TestBed.configureTestingModule({
      imports: [Home],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: Keycloak, useValue: { authenticated, login: jest.fn() } },
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    return fixture;
  };

  const answer = async (
    fixture: ReturnType<typeof setup>,
    roles?: string[],
  ): Promise<HTMLElement> => {
    httpMock.expectOne(aboutUrl).flush({
      title: 'Test Metadata Point',
      description: 'Describes test data.',
      publisher: 'Health-RI',
    });
    httpMock
      .expectOne(summaryUrl)
      .flush({ resource_types: [{ iri: DATASET, count: 3 }], schema_count: 2 });
    if (roles !== undefined) {
      httpMock.expectOne(meUrl).flush({ sub: 'x', roles });
    }
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  };

  afterEach(() => {
    httpMock.verify();
  });

  it('introduces the Metadata Point with its own title and description', async () => {
    const element = await answer(setup(false));

    expect(element.querySelector('h1')?.textContent).toBe('Test Metadata Point');
    expect(element.textContent).toContain('Describes test data.');
    expect(element.textContent).toContain('Health-RI');
  });

  it('offers a link per resource type with its count', async () => {
    const element = await answer(setup(false));

    const links = Array.from(element.querySelectorAll('.home__types a'));
    expect(links.map((link) => link.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'Dataset (3)',
    ]);
  });

  it('asks a signed-out visitor to log in, and asks the API nothing about them', async () => {
    const element = await answer(setup(false));

    expect(element.textContent).toContain('Publish and keep records in order');
    expect(element.textContent?.replace(/\s+/g, ' ')).toContain('Browse schemas (2)');
    expect(element.textContent).not.toContain('New record');
  });

  it('gives a signed-in person their shortcuts, and schema creation only to a curator', async () => {
    const element = await answer(setup(true), ['schema-curator']);

    expect(element.textContent).toContain('New record');
    expect(element.textContent).toContain('Your records');
    expect(element.textContent).toContain('New schema');
  });

  it('hides schema creation from a signed-in person who may not change schemas', async () => {
    const element = await answer(setup(true), []);

    expect(element.textContent).toContain('New record');
    expect(element.textContent).not.toContain('New schema');
  });

  it('searches the catalogue with the typed text', async () => {
    const fixture = setup(false);
    const element = await answer(fixture);
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    const input = element.querySelector<HTMLInputElement>('#home-search');
    if (input === null) {
      throw new Error('no search input');
    }
    input.value = 'heart';
    input.dispatchEvent(new Event('input'));
    element.querySelector('form')?.dispatchEvent(new Event('submit'));

    expect(navigate).toHaveBeenCalledWith(['/resources'], { queryParams: { q: 'heart' } });
  });

  it('says so when the description cannot be loaded, and still shows the rest', async () => {
    const fixture = setup(false);
    httpMock.expectOne(aboutUrl).flush(null, { status: 500, statusText: 'Server Error' });
    httpMock
      .expectOne(summaryUrl)
      .flush({ resource_types: [{ iri: DATASET, count: 3 }], schema_count: 2 });
    await fixture.whenStable();
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    expect(element.textContent).toContain('Unable to load the description');
    expect(element.querySelectorAll('.home__types a')).toHaveLength(1);
  });
});
