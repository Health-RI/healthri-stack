import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ConfigService } from '../../core/config.service';
import type { Request } from '../../core/request.model';
import { aRequest, problem } from '../request.fixture';
import { RequestEditor } from './request-editor';

const ID = '11111111-1111-4111-8111-111111111111';

describe('RequestEditor', () => {
  let http: HttpTestingController;
  let api: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    api = `${TestBed.inject(ConfigService).apiBaseUrl}/api/requests`;
  });

  afterEach(() => {
    http.verify();
  });

  /** Opens the editor on a request the server answers with. */
  async function open(request: Request): Promise<ComponentFixture<RequestEditor>> {
    const fixture = TestBed.createComponent(RequestEditor);
    fixture.componentRef.setInput('id', ID);
    fixture.detectChanges();
    http.expectOne(`${api}/${ID}`).flush(request);
    await Promise.resolve();
    fixture.detectChanges();
    // A request that is read-only shows its conversation, which asks for its messages; answer
    // that before waiting, since `whenStable()` would otherwise wait on it forever.
    for (const comments of http.match(`${api}/${ID}/comments`)) {
      comments.flush([]);
    }
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  const root = (fixture: ComponentFixture<RequestEditor>) => fixture.nativeElement as HTMLElement;
  const text = (fixture: ComponentFixture<RequestEditor>) => root(fixture).textContent ?? '';
  const button = (fixture: ComponentFixture<RequestEditor>, name: string) =>
    Array.from(root(fixture).querySelectorAll('button')).find(
      (candidate) => candidate.textContent?.trim() === name,
    ) as HTMLButtonElement;

  function type(fixture: ComponentFixture<RequestEditor>, selector: string, value: string) {
    const field = root(fixture).querySelector(selector) as HTMLInputElement;
    field.value = value;
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  /** Clicks a button that saves, and lets the test answer the PUT it sends. */
  function clickSaving(
    fixture: ComponentFixture<RequestEditor>,
    name: string,
    section: string,
  ): TestRequest {
    button(fixture, name).click();
    return http.expectOne(`${api}/${ID}/${section}`);
  }

  async function answer(
    fixture: ComponentFixture<RequestEditor>,
    request: TestRequest,
    body: unknown,
    status = 200,
  ) {
    request.flush(body, { status, statusText: String(status) });
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const stepStates = (fixture: ComponentFixture<RequestEditor>) =>
    Array.from(root(fixture).querySelectorAll('.ui-stepper__step')).map(
      (step) => step.className.match(/ui-stepper__step--(\w+)/)?.[1],
    );

  it('shows the request’s title, reference and dataset, and a stepper starting at the first section', async () => {
    const fixture = await open(aRequest());
    expect(text(fixture)).toContain('CAS-00001');
    expect(text(fixture)).toContain('Cohort data');
    expect(root(fixture).querySelectorAll('.ui-stepper__step').length).toBe(5);
    expect(stepStates(fixture)).toEqual([
      'current',
      'complete',
      'complete',
      'complete',
      'complete',
    ]);
    expect(root(fixture).querySelector('dr-requestor-step')).not.toBeNull();
  });

  it('shows what the server says is missing as incomplete sections', async () => {
    const fixture = await open(aRequest({ missing: [problem('project.title')] }));
    expect(stepStates(fixture)).toEqual([
      'current',
      'incomplete',
      'complete',
      'complete',
      'complete',
    ]);
  });

  it('says so when the request cannot be loaded', async () => {
    const fixture = TestBed.createComponent(RequestEditor);
    fixture.componentRef.setInput('id', ID);
    fixture.detectChanges();
    http
      .expectOne(`${api}/${ID}`)
      .flush({ error: 'request not found' }, { status: 404, statusText: 'Not Found' });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(root(fixture).querySelector('ui-banner')?.textContent).toContain('request not found');
  });

  it('moves on without a request when nothing in the section has changed', async () => {
    const fixture = await open(aRequest());
    button(fixture, 'Save and continue').click();
    fixture.detectChanges();
    http.expectNone(`${api}/${ID}/requestor`);
    expect(root(fixture).querySelector('dr-project-step')).not.toBeNull();
  });

  it('saves what was typed when moving on, then shows the next section with the server’s answer', async () => {
    const fixture = await open(aRequest());
    type(fixture, 'input[type=text]', 'Ada');

    const put = clickSaving(fixture, 'Save and continue', 'requestor');
    expect(put.request.method).toBe('PUT');
    expect(put.request.body).toEqual({ ...aRequest().requestor, first_name: 'Ada' });
    await answer(
      fixture,
      put,
      aRequest({ requestor: { ...aRequest().requestor, first_name: 'Ada' } }),
    );

    expect(root(fixture).querySelector('dr-project-step')).not.toBeNull();
  });

  it('keeps every edit made before the page has re-rendered, as browser autofill makes them', async () => {
    const fixture = await open(aRequest());
    const typeNoRender = (selector: string, value: string) => {
      const field = root(fixture).querySelector(selector) as HTMLInputElement;
      field.value = value;
      field.dispatchEvent(new Event('input'));
    };
    // Three fields in one go, with no change detection in between.
    typeNoRender('input[type=text]', 'Ada');
    typeNoRender('input[type=email]', 'ada@example.org');
    (root(fixture).querySelectorAll('input[type=radio]')[1] as HTMLInputElement).dispatchEvent(
      new Event('change'),
    );
    fixture.detectChanges();

    const put = clickSaving(fixture, 'Save and continue', 'requestor');
    expect(put.request.body).toMatchObject({
      first_name: 'Ada',
      email: 'ada@example.org',
      requester_kind: 'natural_person',
    });
    await answer(fixture, put, aRequest());
  });

  it('also saves a changed section when jumping to another through the stepper', async () => {
    const fixture = await open(aRequest());
    type(fixture, 'input[type=text]', 'Ada');

    (root(fixture).querySelectorAll('.ui-stepper__step')[2] as HTMLButtonElement).click();
    const put = http.expectOne(`${api}/${ID}/requestor`);
    await answer(fixture, put, aRequest());

    expect(root(fixture).querySelector('dr-approvals-step')).not.toBeNull();
  });

  it('stays on the section and shows the server’s message when it refuses what was typed', async () => {
    const fixture = await open(aRequest());
    type(fixture, 'input[type=email]', 'nope');

    const put = clickSaving(fixture, 'Save and continue', 'requestor');
    await answer(
      fixture,
      put,
      {
        error: 'the request has problems',
        problems: [problem('requestor.email', 'Enter an email address.')],
      },
      422,
    );

    expect(root(fixture).querySelector('dr-requestor-step')).not.toBeNull();
    expect(root(fixture).querySelector('.field-error')?.textContent).toBe(
      'Enter an email address.',
    );
    expect(root(fixture).querySelector('ui-banner')?.textContent).toContain('need attention');
  });

  it('says so, and stays put, when saving fails for any other reason', async () => {
    const fixture = await open(aRequest());
    type(fixture, 'input[type=text]', 'Ada');

    const put = clickSaving(fixture, 'Save and continue', 'requestor');
    await answer(fixture, put, { error: 'the request store is unavailable' }, 502);

    expect(root(fixture).querySelector('dr-requestor-step')).not.toBeNull();
    expect(root(fixture).querySelector('ui-banner')?.textContent).toContain(
      'request store is unavailable',
    );
  });

  it('goes back a section, and not before the first', async () => {
    const fixture = await open(aRequest());
    expect(button(fixture, 'Back').disabled).toBe(true);

    button(fixture, 'Save and continue').click();
    fixture.detectChanges();
    expect(button(fixture, 'Back').disabled).toBe(false);
    button(fixture, 'Back').click();
    fixture.detectChanges();
    expect(root(fixture).querySelector('dr-requestor-step')).not.toBeNull();
  });

  describe('documents', () => {
    async function onApprovals(request: Request = aRequest()) {
      const fixture = await open(request);
      (root(fixture).querySelectorAll('.ui-stepper__step')[2] as HTMLButtonElement).click();
      fixture.detectChanges();
      return fixture;
    }

    const pdf = () => new File([new Uint8Array(10)], 'plan.pdf', { type: 'application/pdf' });

    function choose(fixture: ComponentFixture<RequestEditor>, file: File) {
      const input = root(fixture).querySelector('input[type=file]') as HTMLInputElement;
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      input.dispatchEvent(new Event('change'));
      fixture.detectChanges();
    }

    it('uploads a chosen document, then shows it attached', async () => {
      const fixture = await onApprovals(
        aRequest({ approvals: { ...aRequest().approvals, has_dmp: true } }),
      );
      choose(fixture, pdf());

      const put = http.expectOne(`${api}/${ID}/attachments/dmp`);
      expect(put.request.method).toBe('PUT');
      await answer(
        fixture,
        put,
        aRequest({ attachments: [{ kind: 'dmp', file_name: 'plan.pdf' }] }),
      );

      expect(root(fixture).querySelector('.ui-file-upload__name')?.textContent).toBe('plan.pdf');
    });

    it('does not send a file that is not accepted, and says why', async () => {
      const fixture = await onApprovals(
        aRequest({ approvals: { ...aRequest().approvals, has_dmp: true } }),
      );
      choose(fixture, new File(['<html>'], 'x.html', { type: 'text/html' }));

      http.expectNone(`${api}/${ID}/attachments/dmp`);
      expect(root(fixture).querySelector('ui-file-upload .field-error')?.textContent).toContain(
        'not accepted',
      );
    });

    it('keeps answers typed but not yet saved when a document is attached', async () => {
      const fixture = await onApprovals();
      // Answer "yes" to the DMP question, which has not been saved, so the upload appears.
      const dmp = Array.from(root(fixture).querySelectorAll('fieldset')).find((group) =>
        group.textContent?.includes('data management plan'),
      ) as HTMLElement;
      (dmp.querySelectorAll('input[type=radio]')[0] as HTMLInputElement).dispatchEvent(
        new Event('change'),
      );
      fixture.detectChanges();
      choose(fixture, pdf());

      const put = http.expectOne(`${api}/${ID}/attachments/dmp`);
      await answer(
        fixture,
        put,
        aRequest({ attachments: [{ kind: 'dmp', file_name: 'plan.pdf' }] }),
      );

      // The upload's answer did not throw the unsaved "yes" away: the upload is still offered.
      expect(root(fixture).querySelector('.ui-file-upload__name')?.textContent).toBe('plan.pdf');
    });

    it('says so when an upload fails', async () => {
      const fixture = await onApprovals(
        aRequest({ approvals: { ...aRequest().approvals, has_dmp: true } }),
      );
      choose(fixture, pdf());
      await answer(
        fixture,
        http.expectOne(`${api}/${ID}/attachments/dmp`),
        { error: 'the file is too large' },
        413,
      );
      expect(root(fixture).querySelector('ui-file-upload .field-error')?.textContent).toContain(
        'too large',
      );
    });

    it('removes an attached document', async () => {
      const fixture = await onApprovals(
        aRequest({
          approvals: { ...aRequest().approvals, has_dmp: true },
          attachments: [{ kind: 'dmp', file_name: 'plan.pdf' }],
        }),
      );
      (root(fixture).querySelector('ui-file-upload button') as HTMLButtonElement).click();
      const del = http.expectOne(`${api}/${ID}/attachments/dmp`);
      expect(del.request.method).toBe('DELETE');
      await answer(fixture, del, aRequest());
      expect(root(fixture).querySelector('.ui-file-upload__name')).toBeNull();
    });
  });

  describe('submitting', () => {
    async function onLastSection() {
      const fixture = await open(aRequest());
      (root(fixture).querySelectorAll('.ui-stepper__step')[4] as HTMLButtonElement).click();
      fixture.detectChanges();
      return fixture;
    }

    it('offers Submit instead of Save and continue on the last section', async () => {
      const fixture = await onLastSection();
      expect(button(fixture, 'Submit request')).toBeTruthy();
      expect(() => button(fixture, 'Save and continue').click()).toThrow();
    });

    it('submits, then shows the request read-only with a confirmation', async () => {
      const fixture = await onLastSection();
      button(fixture, 'Submit request').click();
      const post = http.expectOne(`${api}/${ID}/submit`);
      expect(post.request.method).toBe('POST');
      post.flush(aRequest({ status: 'submitted', can_edit: false }));
      // Now read-only, so the conversation appears and asks for its messages. Not
      // `whenStable()` before answering that: it would wait on the very request being awaited.
      await Promise.resolve();
      fixture.detectChanges();
      http.expectOne(`${api}/${ID}/comments`).flush([]);
      await fixture.whenStable();
      fixture.detectChanges();

      expect(root(fixture).querySelector('dr-request-summary')).not.toBeNull();
      expect(root(fixture).querySelector('ui-stepper')).toBeNull();
      expect(root(fixture).querySelector('ui-banner')?.textContent).toContain('has been submitted');
    });

    it('takes the person to the first section with a problem when the server refuses', async () => {
      const fixture = await onLastSection();
      button(fixture, 'Submit request').click();
      const post = http.expectOne(`${api}/${ID}/submit`);
      await answer(
        fixture,
        post,
        {
          error: 'the request has problems',
          problems: [problem('spe.use_health_ri_spe'), problem('project.title')],
        },
        422,
      );

      expect(root(fixture).querySelector('dr-project-step')).not.toBeNull();
      expect(stepStates(fixture)).toEqual(['complete', 'current', 'complete', 'error', 'complete']);
    });
  });

  it('shows a request that is not theirs to change as a read-only summary, with no stepper', async () => {
    const fixture = await open(
      aRequest({
        can_edit: false,
        stage: 'Pre-Screening',
        attachments: [{ kind: 'dmp', file_name: 'plan.pdf' }],
      }),
    );
    expect(root(fixture).querySelector('dr-request-summary')).not.toBeNull();
    expect(root(fixture).querySelector('dr-attachment-list')?.textContent).toContain('plan.pdf');
    expect(root(fixture).querySelector('dr-comments')).not.toBeNull();
    expect(root(fixture).querySelector('ui-stepper')).toBeNull();
    expect(text(fixture)).toContain('Pre-Screening');
  });
});
