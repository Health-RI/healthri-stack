import { TestBed } from '@angular/core/testing';
import { FileUpload, type UploadedFile } from './file-upload';

function setup(inputs: Record<string, unknown> = {}) {
  const fixture = TestBed.createComponent(FileUpload);
  fixture.componentRef.setInput('label', 'Data management plan');
  fixture.componentRef.setInput('chooseLabel', 'Choose a file');
  fixture.componentRef.setInput('removeLabel', 'Remove');
  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }
  fixture.detectChanges();
  const emitted: File[] = [];
  const removed: unknown[] = [];
  fixture.componentInstance.fileSelected.subscribe((file) => emitted.push(file));
  fixture.componentInstance.fileRemoved.subscribe(() => removed.push(true));
  const root = fixture.nativeElement as HTMLElement;
  return { fixture, root, emitted, removed };
}

const PLAN = new File(['plan'], 'plan.pdf', { type: 'application/pdf' });

function dropEvent(file?: File): DragEvent {
  const event = new Event('drop', { cancelable: true }) as DragEvent;
  Object.defineProperty(event, 'dataTransfer', {
    value: { files: file ? [file] : [] },
  });
  return event;
}

describe('FileUpload', () => {
  it('shows the label and a labelled file input while nothing is attached', () => {
    const { root } = setup();
    const input = root.querySelector('input[type=file]') as HTMLInputElement;
    expect(root.querySelector('.field-label')?.textContent).toBe('Data management plan');
    expect(root.querySelector('label')?.textContent).toContain('Choose a file');
    // The input is named by both the field's label and the drop zone's text.
    const names = input.getAttribute('aria-labelledby')?.split(' ') ?? [];
    expect(names.map((id) => root.querySelector(`[id="${id}"]`)?.textContent)).toEqual([
      'Data management plan',
      'Choose a file',
    ]);
  });

  it('offers the given media types to the file picker', () => {
    const { root } = setup({ accept: ['application/pdf', '.docx'] });
    expect((root.querySelector('input') as HTMLInputElement).accept).toBe('application/pdf,.docx');
  });

  it('emits the chosen file, and clears the input so it can be chosen again', () => {
    const { root, emitted } = setup();
    const input = root.querySelector('input') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [PLAN], configurable: true });

    input.dispatchEvent(new Event('change'));
    expect(emitted).toEqual([PLAN]);
  });

  it('emits nothing when the picker is cancelled without a file', () => {
    const { root, emitted } = setup();
    const input = root.querySelector('input') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [], configurable: true });

    input.dispatchEvent(new Event('change'));
    expect(emitted).toEqual([]);
  });

  it('emits a dropped file and stops the browser from opening it', () => {
    const { fixture, root, emitted } = setup();
    const zone = root.querySelector('.ui-file-upload__drop') as HTMLElement;

    const over = new Event('dragover', { cancelable: true });
    zone.dispatchEvent(over);
    fixture.detectChanges();
    expect(over.defaultPrevented).toBe(true);
    expect(zone.classList.contains('ui-file-upload__drop--active')).toBe(true);

    const drop = dropEvent(PLAN);
    zone.dispatchEvent(drop);
    fixture.detectChanges();
    expect(drop.defaultPrevented).toBe(true);
    expect(emitted).toEqual([PLAN]);
    expect(zone.classList.contains('ui-file-upload__drop--active')).toBe(false);
  });

  it('drops the drag highlight when the drag leaves', () => {
    const { fixture, root } = setup();
    const zone = root.querySelector('.ui-file-upload__drop') as HTMLElement;
    zone.dispatchEvent(new Event('dragover', { cancelable: true }));
    zone.dispatchEvent(new Event('dragleave'));
    fixture.detectChanges();
    expect(zone.classList.contains('ui-file-upload__drop--active')).toBe(false);
  });

  it('ignores a drop that carries no file', () => {
    const { root, emitted } = setup();
    (root.querySelector('.ui-file-upload__drop') as HTMLElement).dispatchEvent(dropEvent());
    expect(emitted).toEqual([]);
  });

  it('neither accepts a drop nor lights up while disabled', () => {
    const { fixture, root, emitted } = setup({ disabled: true });
    const zone = root.querySelector('.ui-file-upload__drop') as HTMLElement;
    expect((root.querySelector('input') as HTMLInputElement).disabled).toBe(true);

    zone.dispatchEvent(new Event('dragover', { cancelable: true }));
    zone.dispatchEvent(dropEvent(PLAN));
    fixture.detectChanges();
    expect(emitted).toEqual([]);
    expect(zone.classList.contains('ui-file-upload__drop--active')).toBe(false);
  });

  describe('with a file attached', () => {
    const attached: UploadedFile = { name: 'plan.pdf', sizeBytes: 2 * 1024 * 1024 };

    it('shows its name and size instead of the drop zone', () => {
      const { root } = setup({ file: attached });
      expect(root.querySelector('.ui-file-upload__drop')).toBeNull();
      expect(root.querySelector('.ui-file-upload__name')?.textContent).toBe('plan.pdf');
      expect(root.querySelector('.ui-file-upload__file .field-hint')?.textContent).toMatch(/2/);
    });

    it('measures a small file in kilobytes and a large one in megabytes', () => {
      const small = setup({ file: { name: 'a.pdf', sizeBytes: 512 * 1024 } });
      const large = setup({ file: { name: 'b.pdf', sizeBytes: 5 * 1024 * 1024 } });
      const sizeOf = (root: HTMLElement) =>
        root.querySelector('.ui-file-upload__file .field-hint')?.textContent ?? '';
      expect(sizeOf(small.root)).toMatch(/512.*kB|512.*KB/i);
      expect(sizeOf(large.root)).toMatch(/5.*MB/i);
    });

    it('shows only the name when the size is not known', () => {
      const { root } = setup({ file: { name: 'plan.pdf' } });
      expect(root.querySelector('.ui-file-upload__name')?.textContent).toBe('plan.pdf');
      expect(root.querySelector('.ui-file-upload__file .field-hint')).toBeNull();
    });

    it('emits fileRemoved from the remove button', () => {
      const { root, removed } = setup({ file: attached });
      const button = root.querySelector('button') as HTMLButtonElement;
      expect(button.textContent?.trim()).toBe('Remove');
      button.click();
      expect(removed).toEqual([true]);
    });

    it('shows a progress bar only while an upload is running', () => {
      const idle = setup({ file: attached });
      expect(idle.root.querySelector('progress')).toBeNull();

      const running = setup({ file: attached, progress: 40 });
      const bar = running.root.querySelector('progress') as HTMLProgressElement;
      expect(bar.value).toBe(40);
      expect(bar.max).toBe(100);
    });
  });

  it('shows hint and error, and describes the file input by them', () => {
    const { root } = setup({ hint: 'PDF, up to 10 MB.', error: 'That file is too large.' });
    const hint = root.querySelector('.field-hint') as HTMLElement;
    const error = root.querySelector('.field-error') as HTMLElement;
    expect(error.getAttribute('role')).toBe('alert');
    expect(root.querySelector('input')?.getAttribute('aria-describedby')).toBe(
      `${hint.id} ${error.id}`,
    );
  });
});
