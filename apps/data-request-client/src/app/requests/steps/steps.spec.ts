import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { aRequest } from '../request.fixture';
import { ApprovalsStep } from './approvals-step';
import { ConfirmationStep } from './confirmation-step';
import { ProjectStep } from './project-step';
import { RequestorStep } from './requestor-step';
import { SpeStep } from './spe-step';

beforeEach(() => {
  TestBed.configureTestingModule({ providers: [provideHttpClient()] });
});

function render<T extends { changed: { subscribe: (next: (value: never) => void) => unknown } }>(
  component: new () => T,
  value: unknown,
  errors: Record<string, string> = {},
) {
  const fixture = TestBed.createComponent(component);
  fixture.componentRef.setInput('value', value);
  fixture.componentRef.setInput('errors', errors);
  fixture.detectChanges();
  const emitted: unknown[] = [];
  fixture.componentInstance.changed.subscribe((next) => emitted.push(next));
  return { fixture, root: fixture.nativeElement as HTMLElement, emitted };
}

const legends = (root: HTMLElement) =>
  Array.from(root.querySelectorAll('legend')).map((legend) => legend.textContent ?? '');
const labels = (root: HTMLElement) =>
  Array.from(root.querySelectorAll('label.field-label')).map((label) => label.textContent ?? '');

describe('RequestorStep', () => {
  it('asks for the explanation only when the requester is something else', () => {
    const plain = render(RequestorStep, aRequest().requestor);
    expect(labels(plain.root).some((text) => text.includes('please specify'))).toBe(false);

    const other = render(RequestorStep, { ...aRequest().requestor, requester_kind: 'other' });
    expect(labels(other.root).some((text) => text.includes('please specify'))).toBe(true);
  });

  it('emits just the field that changed, as a patch', () => {
    const { root, emitted } = render(RequestorStep, aRequest().requestor);
    const first = root.querySelector('input[type=text]') as HTMLInputElement;
    first.value = 'Ada';
    first.dispatchEvent(new Event('input'));
    expect(emitted).toEqual([{ first_name: 'Ada' }]);
  });

  it('emits the chosen kind as the server’s own value', () => {
    const { root, emitted } = render(RequestorStep, aRequest().requestor);
    (root.querySelectorAll('input[type=radio]')[1] as HTMLInputElement).dispatchEvent(
      new Event('change'),
    );
    expect(emitted).toEqual([{ requester_kind: 'natural_person' }]);
  });

  it('shows the server’s message beside the field it belongs to', () => {
    const { root } = render(RequestorStep, aRequest().requestor, {
      email: 'Enter an email address.',
    });
    expect(root.querySelector('input[type=email]')?.getAttribute('aria-invalid')).toBe('true');
    expect(root.querySelector('.field-error')?.textContent).toBe('Enter an email address.');
  });
});

describe('ProjectStep', () => {
  it('asks how data is linked only when it is', () => {
    const unlinked = render(ProjectStep, { ...aRequest().project, linked_to_other_sources: false });
    expect(labels(unlinked.root).some((text) => text.includes('How will the data'))).toBe(false);

    const linked = render(ProjectStep, { ...aRequest().project, linked_to_other_sources: true });
    expect(labels(linked.root).some((text) => text.includes('How will the data'))).toBe(true);
  });

  it('asks the three choice questions as radio groups', () => {
    const { root } = render(ProjectStep, aRequest().project);
    expect(legends(root)).toEqual([
      expect.stringContaining('Purpose for which'),
      expect.stringContaining('anonymous or pseudonymous'),
      expect.stringContaining('linked to data'),
    ]);
  });

  it('emits a purpose as the server’s value', () => {
    const { root, emitted } = render(ProjectStep, aRequest().project);
    const purposes = root.querySelectorAll('fieldset')[0].querySelectorAll('input[type=radio]');
    (purposes[1] as HTMLInputElement).dispatchEvent(new Event('change'));
    expect(emitted).toEqual([{ purpose: 'policy' }]);
  });
});

describe('SpeStep', () => {
  it('asks for the alternative environment only when not using the Health-RI one', () => {
    const using = render(SpeStep, { ...aRequest().spe, use_health_ri_spe: true });
    expect(labels(using.root).some((text) => text.includes('Which other'))).toBe(false);
    const other = render(SpeStep, { ...aRequest().spe, use_health_ri_spe: false });
    expect(labels(other.root).some((text) => text.includes('Which other'))).toBe(true);
  });
});

describe('ConfirmationStep', () => {
  it('shows the two agreements as checkboxes and emits them as booleans', () => {
    const { root, emitted } = render(ConfirmationStep, aRequest().confirmation);
    const boxes = Array.from(root.querySelectorAll('input[type=checkbox]')) as HTMLInputElement[];
    expect(boxes.map((box) => box.checked)).toEqual([false, false]);

    boxes[1].checked = true;
    boxes[1].dispatchEvent(new Event('change'));
    expect(emitted).toEqual([{ information_correct: true }]);
  });

  it('shows the message for an unconfirmed agreement', () => {
    const { root } = render(ConfirmationStep, aRequest().confirmation, {
      information_correct: 'This must be confirmed to submit.',
    });
    expect(root.querySelector('.field-error')?.textContent).toBe(
      'This must be confirmed to submit.',
    );
  });
});

describe('ApprovalsStep documents', () => {
  const uploads = (root: HTMLElement) =>
    Array.from(root.querySelectorAll('ui-file-upload .field-label')).map((l) => l.textContent);

  it('asks for a document only where the answers call for one', () => {
    expect(uploads(render(ApprovalsStep, aRequest().approvals).root)).toEqual([]);

    const answered = {
      ...aRequest().approvals,
      ethics_approval: true,
      has_research_proposal: true,
      has_dmp: false,
    };
    expect(uploads(render(ApprovalsStep, answered).root)).toEqual([
      'Approvals and statements',
      'Research proposal plan',
    ]);
  });

  it('shows an attached file by name and says how an upload is going', () => {
    const { fixture, root } = render(ApprovalsStep, { ...aRequest().approvals, has_dmp: true });
    fixture.componentRef.setInput('attachments', [{ kind: 'dmp', file_name: 'plan.pdf' }]);
    fixture.componentRef.setInput('uploads', { dmp: { progress: 40, error: null } });
    fixture.detectChanges();
    expect(root.querySelector('.ui-file-upload__name')?.textContent).toBe('plan.pdf');
    expect((root.querySelector('progress') as HTMLProgressElement).value).toBe(40);
  });

  it('shows why an upload failed', () => {
    const { fixture, root } = render(ApprovalsStep, { ...aRequest().approvals, has_dmp: true });
    fixture.componentRef.setInput('uploads', { dmp: { progress: null, error: 'Too big.' } });
    fixture.detectChanges();
    expect(root.querySelector('ui-file-upload .field-error')?.textContent).toBe('Too big.');
  });

  it('reports a chosen file with its kind, and a removal by kind', () => {
    const { fixture, root } = render(ApprovalsStep, { ...aRequest().approvals, has_dmp: true });
    const chosen: unknown[] = [];
    const removed: unknown[] = [];
    fixture.componentInstance.fileChosen.subscribe((c) => chosen.push(c));
    fixture.componentInstance.fileRemoved.subscribe((k) => removed.push(k));

    const file = new File(['x'], 'plan.pdf', { type: 'application/pdf' });
    const input = root.querySelector('input[type=file]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));
    expect(chosen).toEqual([{ kind: 'dmp', file }]);

    fixture.componentRef.setInput('attachments', [{ kind: 'dmp', file_name: 'plan.pdf' }]);
    fixture.detectChanges();
    (root.querySelector('ui-file-upload button') as HTMLButtonElement).click();
    expect(removed).toEqual(['dmp']);
  });
});
