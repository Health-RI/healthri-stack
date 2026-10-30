import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ConfigService } from '../core/config.service';
import { RequestFormService, type Outcome } from './request-form.service';
import { aRequest, problem } from './request.fixture';

describe('RequestFormService', () => {
  let forms: RequestFormService;
  let http: HttpTestingController;
  let api: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    forms = TestBed.inject(RequestFormService);
    http = TestBed.inject(HttpTestingController);
    api = `${TestBed.inject(ConfigService).apiBaseUrl}/api/requests`;
  });

  afterEach(() => {
    http.verify();
  });

  describe('steps', () => {
    it('lists the sections in form order, the current one marked current', () => {
      const steps = forms.steps(aRequest(), 'project', {});
      expect(steps.map((step) => step.id)).toEqual([
        'requestor',
        'project',
        'approvals',
        'spe',
        'confirmation',
      ]);
      expect(steps.map((step) => step.state)).toEqual([
        'complete',
        'current',
        'complete',
        'complete',
        'complete',
      ]);
    });

    it('marks a section incomplete when the server says something in it is missing', () => {
      const request = aRequest({
        missing: [problem('project.title'), problem('spe.use_health_ri_spe')],
      });
      const states = forms.steps(request, 'requestor', {}).map((step) => step.state);
      expect(states).toEqual(['current', 'incomplete', 'complete', 'incomplete', 'complete']);
    });

    it('marks a section with a message as having problems, ahead of merely incomplete', () => {
      const request = aRequest({ missing: [problem('project.title')] });
      const states = forms
        .steps(request, 'requestor', { 'project.title': 'This field is required.' })
        .map((step) => step.state);
      expect(states[1]).toBe('error');
    });

    it('lets the person go to any section', () => {
      expect(forms.steps(aRequest(), 'requestor', {}).every((step) => step.reachable)).toBe(true);
    });
  });

  describe('field messages', () => {
    const problems = [
      problem('project.title', 'Required'),
      problem('project.title', 'Second'),
      problem('spe.alternative_spe', 'Needed'),
    ];

    it('keeps the first message per field, addressed by path', () => {
      expect(forms.errorsOf(problems)).toEqual({
        'project.title': 'Required',
        'spe.alternative_spe': 'Needed',
      });
    });

    it('narrows to one section and keys by field within it', () => {
      const errors = forms.errorsOf(problems);
      expect(forms.errorsIn('project', errors)).toEqual({ title: 'Required' });
      expect(forms.errorsIn('approvals', errors)).toEqual({});
    });

    it('drops one section’s messages and keeps the rest', () => {
      const errors = forms.errorsOf(problems);
      expect(forms.withoutSection(errors, 'project')).toEqual({
        'spe.alternative_spe': 'Needed',
      });
    });

    it('finds the first section, in form order, that has a message', () => {
      expect(forms.firstSectionWithErrors(forms.errorsOf(problems))).toBe('project');
      expect(forms.firstSectionWithErrors({})).toBeNull();
    });

    it('recognises which section a path belongs to', () => {
      expect(forms.sectionOf('project.title')).toBe('project');
      expect(forms.sectionOf('dataset.identifier')).toBeNull();
      expect(forms.sectionOf('spe')).toBe('spe');
    });
  });

  describe('moving between sections', () => {
    it('knows the next and previous section, and where the form ends', () => {
      expect(forms.next('requestor')).toBe('project');
      expect(forms.next('confirmation')).toBeNull();
      expect(forms.previous('project')).toBe('requestor');
      expect(forms.previous('requestor')).toBeNull();
      expect(forms.isLast('confirmation')).toBe(true);
      expect(forms.isLast('spe')).toBe(false);
    });
  });

  describe('unsaved changes', () => {
    it('sees a change only in the section asked about', () => {
      const saved = forms.contentOf(aRequest());
      const edited = { ...saved, project: { ...saved.project, title: 'New' } };
      expect(forms.isChanged('project', saved, edited)).toBe(true);
      expect(forms.isChanged('requestor', saved, edited)).toBe(false);
    });
  });

  describe('applying a patch', () => {
    it('changes only the named fields of only that section', () => {
      const content = forms.contentOf(aRequest());
      const patched = forms.withPatch(content, 'requestor', { first_name: 'Ada' });
      expect(patched.requestor).toEqual({ ...content.requestor, first_name: 'Ada' });
      expect(patched.project).toBe(content.project);
      expect(content.requestor.first_name).toBeNull();
    });

    it('stacks: patching a patched section keeps the earlier change', () => {
      const first = forms.withPatch(forms.contentOf(aRequest()), 'requestor', {
        first_name: 'Ada',
      });
      const second = forms.withPatch(first, 'requestor', { last_name: 'Lovelace' });
      expect(second.requestor).toMatchObject({ first_name: 'Ada', last_name: 'Lovelace' });
    });
  });

  describe('text answers', () => {
    it('treats an emptied box as no answer and keeps typed text exactly', () => {
      expect(forms.blankToNull('')).toBeNull();
      expect(forms.blankToNull('   ')).toBeNull();
      expect(forms.blankToNull('a ')).toBe('a ');
    });
  });

  describe('the dataset from a link', () => {
    it('needs an identifier, and takes an optional title', () => {
      expect(forms.datasetFromParams(undefined, 'T')).toBeNull();
      expect(forms.datasetFromParams('  ', 'T')).toBeNull();
      expect(forms.datasetFromParams(' https://x/1 ', 'Cohort')).toEqual({
        identifier: 'https://x/1',
        title: 'Cohort',
      });
      expect(forms.datasetFromParams('https://x/1', undefined)).toEqual({
        identifier: 'https://x/1',
        title: null,
      });
    });
  });

  describe('saving', () => {
    const content = () => forms.contentOf(aRequest());

    it('saves a section to its own endpoint and reports the updated request', () => {
      let outcome: Outcome | undefined;
      forms.save('r1', 'project', content()).subscribe((result) => (outcome = result));

      const request = http.expectOne(`${api}/r1/project`);
      expect(request.request.method).toBe('PUT');
      const updated = aRequest({ id: 'r1' });
      request.flush(updated);
      expect(outcome).toEqual({ kind: 'done', request: updated });
    });

    it('turns a 422 with problems into a rejection rather than an error', () => {
      let outcome: Outcome | undefined;
      forms.save('r1', 'requestor', content()).subscribe((result) => (outcome = result));

      http
        .expectOne(`${api}/r1/requestor`)
        .flush(
          { error: 'the request has problems', problems: [problem('requestor.email', 'Bad')] },
          { status: 422, statusText: 'Unprocessable Entity' },
        );
      expect(outcome).toEqual({ kind: 'rejected', problems: [problem('requestor.email', 'Bad')] });
    });

    it('lets any other failure through as an error', () => {
      let failed = false;
      forms.save('r1', 'spe', content()).subscribe({ error: () => (failed = true) });
      http
        .expectOne(`${api}/r1/spe`)
        .flush({ error: 'x' }, { status: 502, statusText: 'Bad Gateway' });
      expect(failed).toBe(true);
    });

    it('treats a 422 without a problem list as an error too', () => {
      let failed = false;
      forms.save('r1', 'spe', content()).subscribe({ error: () => (failed = true) });
      http
        .expectOne(`${api}/r1/spe`)
        .flush({ error: 'bad json' }, { status: 422, statusText: 'x' });
      expect(failed).toBe(true);
    });

    it('submits through its own endpoint with the same handling', () => {
      let outcome: Outcome | undefined;
      forms.submit('r1').subscribe((result) => (outcome = result));
      const request = http.expectOne(`${api}/r1/submit`);
      expect(request.request.method).toBe('POST');
      request.flush(
        { error: 'x', problems: [problem('project.title')] },
        { status: 422, statusText: 'x' },
      );
      expect(outcome?.kind).toBe('rejected');
    });
  });

  describe('summary', () => {
    it('lists every section with its questions, and the answers given', () => {
      const request = aRequest({
        requestor: { ...aRequest().requestor, requester_kind: 'natural_person', first_name: 'Ada' },
        project: { ...aRequest().project, purpose: 'policy', linked_to_other_sources: false },
        approvals: { ...aRequest().approvals, institute_approval: true },
      });
      const sections = forms.summarize(request);

      expect(sections.map((section) => section.title)).toEqual([
        'Requestor',
        'Project and dataset',
        'Approvals and plans',
        'Processing environment',
        'Confirmation',
      ]);
      const row = (section: number, label: string) =>
        sections.at(section)?.rows.find((candidate) => candidate.label.startsWith(label))?.value;
      expect(row(0, 'First name')).toBe('Ada');
      expect(row(0, 'Are you requesting')).toBe('As an individual (natural person)');
      expect(row(1, 'Purpose for which')).toBe('Policy');
      expect(row(1, 'Will the data be linked')).toBe('No');
      expect(row(2, 'Was approval given by your institute')).toBe('Yes');
      expect(row(0, 'Last name')).toBe('—');
    });
  });
});
