import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { ConfigService } from '../../core/config.service';
import { aRequest } from '../request.fixture';
import { NewRequest } from './new-request';

const IRI = 'https://metadata-point.example/dataset/1';

describe('NewRequest', () => {
  let http: HttpTestingController;
  let router: Router;
  let api: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    api = `${TestBed.inject(ConfigService).apiBaseUrl}/api`;
  });

  afterEach(() => {
    http.verify();
  });

  function open(dataset?: string): ComponentFixture<NewRequest> {
    const fixture = TestBed.createComponent(NewRequest);
    if (dataset !== undefined) {
      fixture.componentRef.setInput('dataset', dataset);
    }
    fixture.detectChanges();
    return fixture;
  }

  /** Answers the dataset lookup the page makes on arrival. */
  async function answerLookup(
    fixture: ComponentFixture<NewRequest>,
    body: unknown,
    status = 200,
  ): Promise<void> {
    const lookup = http.expectOne((request) => request.url === `${api}/datasets/resolve`);
    expect(lookup.request.params.get('iri')).toBe(IRI);
    lookup.flush(body, { status, statusText: String(status) });
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const root = (fixture: ComponentFixture<NewRequest>) => fixture.nativeElement as HTMLElement;

  it('asks which dataset is meant when the link carried none, and looks nothing up', () => {
    const fixture = open();
    expect(root(fixture).querySelector('ui-banner')?.textContent).toContain(
      'starts from a dataset',
    );
    expect(root(fixture).querySelector('button')).toBeNull();
    http.expectNone((request) => request.url.includes('/datasets/'));
  });

  it('looks the dataset up and names it by the catalog’s title', async () => {
    const fixture = open(IRI);
    await answerLookup(fixture, { identifier: IRI, title: 'Cohort data' });
    expect(root(fixture).textContent).toContain('Cohort data');
    http.expectNone(`${api}/requests`);
  });

  it('falls back to the identifier when the catalog gave no title', async () => {
    const fixture = open(IRI);
    await answerLookup(fixture, { identifier: IRI, title: null });
    expect(root(fixture).textContent).toContain(IRI);
  });

  it('says a dataset the catalog does not know is not found, and offers no way to start', async () => {
    const fixture = open(IRI);
    await answerLookup(fixture, { error: 'dataset not found in the catalog' }, 404);
    expect(root(fixture).querySelector('ui-banner')?.textContent).toContain('not found');
    expect(root(fixture).querySelector('button')).toBeNull();
  });

  it('starts the request by naming the dataset, then opens it', async () => {
    const navigate = jest.spyOn(router, 'navigate').mockResolvedValue(true);
    const fixture = open(IRI);
    await answerLookup(fixture, { identifier: IRI, title: 'Cohort data' });

    (root(fixture).querySelector('button') as HTMLButtonElement).click();
    const post = http.expectOne(`${api}/requests`);
    expect(post.request.body).toEqual({ dataset_identifier: IRI });
    post.flush(aRequest({ id: 'new-id' }));

    expect(navigate).toHaveBeenCalledWith(['/requests', 'new-id'], { replaceUrl: true });
  });

  it('says so when the request could not be started, and lets the person try again', async () => {
    const fixture = open(IRI);
    await answerLookup(fixture, { identifier: IRI, title: 'Cohort data' });
    const start = root(fixture).querySelector('button') as HTMLButtonElement;

    start.click();
    http
      .expectOne(`${api}/requests`)
      .flush({ error: 'the request store is unavailable' }, { status: 502, statusText: 'x' });
    fixture.detectChanges();

    expect(root(fixture).querySelector('ui-banner')?.textContent).toContain(
      'request store is unavailable',
    );
    expect(start.disabled).toBe(false);
  });
});
