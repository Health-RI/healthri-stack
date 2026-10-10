import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ConfigService } from '../../core/config.service';
import { SourceForm } from './source-form';

describe('SourceForm', () => {
  let fixture: ComponentFixture<SourceForm>;
  let httpMock: HttpTestingController;
  let root: HTMLElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SourceForm],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SourceForm);
    fixture.detectChanges();
    root = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => {
    httpMock.verify();
  });

  function type(input: HTMLInputElement, value: string): void {
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function inputs(): HTMLInputElement[] {
    return Array.from(root.querySelectorAll('input[type=url], input[type=text]'));
  }

  it('fills in the SPARQL endpoint from the base URL and posts the new source', () => {
    const [label, baseUrl, endpoint] = inputs();
    type(label, ' Alpha ');
    type(baseUrl, 'https://alpha.example');
    expect(endpoint.value).toBe('https://alpha.example/api/search/sparql');

    const saved = jest.fn();
    fixture.componentInstance.saved.subscribe(saved);
    root.querySelector<HTMLButtonElement>('button')?.click();

    const request = httpMock.expectOne(`${TestBed.inject(ConfigService).apiBaseUrl}/api/sources`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      label: 'Alpha',
      kind: 'fdp',
      base_url: 'https://alpha.example',
      sparql_endpoint_url: 'https://alpha.example/api/search/sparql',
      active: true,
    });
    request.flush({});
    expect(saved).toHaveBeenCalled();
  });

  it('shows the server message when saving fails', () => {
    const [label, baseUrl] = inputs();
    type(label, 'Alpha');
    type(baseUrl, 'https://alpha.example');
    root.querySelector<HTMLButtonElement>('button')?.click();

    httpMock.expectOne(`${TestBed.inject(ConfigService).apiBaseUrl}/api/sources`).flush(
      { error: 'conflict: a source with this base_url is already registered' },
      {
        status: 409,
        statusText: 'Conflict',
      },
    );
    fixture.detectChanges();

    expect(root.textContent).toContain('already registered');
  });

  it('does not send an incomplete form', () => {
    root.querySelector<HTMLButtonElement>('button')?.click();

    httpMock.expectNone(`${TestBed.inject(ConfigService).apiBaseUrl}/api/sources`);
  });
});
