import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { ConfigService } from '../../core/config.service';
import { aRequest } from '../request.fixture';
import { NewRequest } from './new-request';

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
    api = `${TestBed.inject(ConfigService).apiBaseUrl}/api/requests`;
  });

  afterEach(() => {
    http.verify();
  });

  function open(params: { dataset?: string; title?: string }): ComponentFixture<NewRequest> {
    const fixture = TestBed.createComponent(NewRequest);
    if (params.dataset !== undefined) {
      fixture.componentRef.setInput('dataset', params.dataset);
    }
    if (params.title !== undefined) {
      fixture.componentRef.setInput('title', params.title);
    }
    fixture.detectChanges();
    return fixture;
  }

  const root = (fixture: ComponentFixture<NewRequest>) => fixture.nativeElement as HTMLElement;

  it('asks which dataset is meant when the link carried none, and offers no way to start', () => {
    const fixture = open({});
    expect(root(fixture).querySelector('ui-banner')?.textContent).toContain(
      'starts from a dataset',
    );
    expect(root(fixture).querySelector('button')).toBeNull();
  });

  it('names the dataset, by title when it has one, without starting anything yet', () => {
    const fixture = open({ dataset: 'https://fdp.example/dataset/1', title: 'Cohort data' });
    expect(root(fixture).textContent).toContain('Cohort data');
    http.expectNone(api);
  });

  it('falls back to the identifier when there is no title', () => {
    const fixture = open({ dataset: 'https://fdp.example/dataset/1' });
    expect(root(fixture).textContent).toContain('https://fdp.example/dataset/1');
  });

  it('starts the request when asked, then opens it', () => {
    const navigate = jest.spyOn(router, 'navigate').mockResolvedValue(true);
    const fixture = open({ dataset: 'https://fdp.example/dataset/1', title: 'Cohort data' });

    (root(fixture).querySelector('button') as HTMLButtonElement).click();
    const post = http.expectOne(api);
    expect(post.request.body).toEqual({
      dataset: { identifier: 'https://fdp.example/dataset/1', title: 'Cohort data' },
    });
    post.flush(aRequest({ id: 'new-id' }));

    expect(navigate).toHaveBeenCalledWith(['/requests', 'new-id'], { replaceUrl: true });
  });

  it('says so when the request could not be started, and lets the person try again', () => {
    const fixture = open({ dataset: 'https://fdp.example/dataset/1' });
    const start = root(fixture).querySelector('button') as HTMLButtonElement;

    start.click();
    http
      .expectOne(api)
      .flush({ error: 'the request store is unavailable' }, { status: 502, statusText: 'x' });
    fixture.detectChanges();

    expect(root(fixture).querySelector('ui-banner')?.textContent).toContain(
      'request store is unavailable',
    );
    expect(start.disabled).toBe(false);
  });
});
