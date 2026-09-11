import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { RdfMediaType } from '../../core/rdf-media-type';
import { ResourceEditor } from './resource-editor';

const schemaId = '11111111-1111-1111-1111-111111111111';
const resourceId = '22222222-2222-2222-2222-222222222222';
const submitUrl = `${environment.apiBaseUrl}/api/metadata-schemas/${schemaId}/resources`;
const resourceUrl = `${environment.apiBaseUrl}/api/resources/${resourceId}`;

function setTurtle(fixture: { nativeElement: HTMLElement }, value: string): void {
  const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
  textarea.value = value;
  textarea.dispatchEvent(new Event('input'));
}

function click(fixture: { nativeElement: HTMLElement }): void {
  (fixture.nativeElement.querySelector('button') as HTMLButtonElement).click();
}

describe('ResourceEditor', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ResourceEditor],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('submits a new resource and navigates to it on success', async () => {
    const fixture = TestBed.createComponent(ResourceEditor);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();
    const navigateSpy = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    setTurtle(fixture, '<urn:x> a <urn:Thing> .');
    fixture.detectChanges();
    click(fixture);

    const request = httpMock.expectOne(submitUrl);
    expect(request.request.headers.get('Content-Type')).toBe(RdfMediaType.turtle);
    expect(request.request.body).toBe('<urn:x> a <urn:Thing> .');
    request.flush({ id: 'new-resource-id' }, { status: 201, statusText: 'Created' });

    await fixture.whenStable();

    expect(navigateSpy).toHaveBeenCalledWith([
      '/schemas',
      schemaId,
      'resources',
      'new-resource-id',
    ]);
  });

  it('rejects an empty submission client-side, without any request', async () => {
    const fixture = TestBed.createComponent(ResourceEditor);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    setTurtle(fixture, '   ');
    fixture.detectChanges();
    click(fixture);
    fixture.detectChanges();

    httpMock.expectNone(submitUrl);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Enter some Turtle before submitting.',
    );
  });

  it('renders a 422 validation report inline instead of navigating', async () => {
    const fixture = TestBed.createComponent(ResourceEditor);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();
    const navigateSpy = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    setTurtle(fixture, '<urn:x> a <urn:Thing> .');
    fixture.detectChanges();
    click(fixture);

    httpMock.expectOne(submitUrl).flush(
      {
        conforms: false,
        violations: [
          { focus_node: 'urn:x', result_path: 'urn:title', message: 'missing required title' },
        ],
      },
      { status: 422, statusText: 'Unprocessable Entity' },
    );

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('missing required title');
    expect(compiled.textContent).toContain('urn:title');
    expect(navigateSpy).not.toHaveBeenCalled();
  });

  it('shows a generic error banner for a non-validation failure', async () => {
    const fixture = TestBed.createComponent(ResourceEditor);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    setTurtle(fixture, '<urn:x> a <urn:Thing> .');
    fixture.detectChanges();
    click(fixture);

    httpMock
      .expectOne(submitUrl)
      .flush('boom', { status: 500, statusText: 'Internal Server Error' });

    await fixture.whenStable();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Unable to submit this resource.',
    );
  });

  it('prefills the textarea from the existing resource and PUTs on save', async () => {
    const fixture = TestBed.createComponent(ResourceEditor);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('id', resourceId);
    fixture.detectChanges();

    httpMock
      .expectOne(
        (request) =>
          request.url === resourceUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush('<urn:existing> a <urn:Thing> .');

    await fixture.whenStable();
    fixture.detectChanges();

    const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.value).toBe('<urn:existing> a <urn:Thing> .');

    const navigateSpy = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    click(fixture);

    const request = httpMock.expectOne(resourceUrl);
    expect(request.request.method).toBe('PUT');
    request.flush(null, { status: 204, statusText: 'No Content' });

    await fixture.whenStable();

    expect(navigateSpy).toHaveBeenCalledWith(['/schemas', schemaId, 'resources', resourceId]);
  });
});
