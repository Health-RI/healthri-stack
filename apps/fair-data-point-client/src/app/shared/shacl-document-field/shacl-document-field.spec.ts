import { TestBed } from '@angular/core/testing';
import { ShaclDocumentField } from './shacl-document-field';

function fileList(file: File): FileList {
  return { 0: file, length: 1, item: () => file } as unknown as FileList;
}

// `FileReader`'s `onload` fires on jsdom's own macrotask (a `setImmediate`), not a microtask -
// polling is more robust here than guessing the right `setTimeout`/`setImmediate` delay to await.
async function waitUntilValue(fixture: { componentInstance: ShaclDocumentField }): Promise<void> {
  for (let attempt = 0; attempt < 50 && fixture.componentInstance.value() === ''; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe('ShaclDocumentField', () => {
  it('updates value when typing in the textarea', () => {
    const fixture = TestBed.createComponent(ShaclDocumentField);
    fixture.componentRef.setInput('value', '');
    fixture.detectChanges();

    const textarea: HTMLTextAreaElement = fixture.nativeElement.querySelector('textarea');
    textarea.value = '@prefix ex: <http://example.com/> .';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(fixture.componentInstance.value()).toBe('@prefix ex: <http://example.com/> .');
  });

  it('reads a dropped file into value', async () => {
    const fixture = TestBed.createComponent(ShaclDocumentField);
    fixture.componentRef.setInput('value', '');
    fixture.detectChanges();

    const file = new File(['@prefix ex: <http://example.com/> .'], 'shape.ttl', {
      type: 'text/turtle',
    });
    const dropzone: HTMLElement = fixture.nativeElement.querySelector('.shacl-document-field');
    const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
    Object.assign(dropEvent, { dataTransfer: { files: fileList(file) } });
    dropzone.dispatchEvent(dropEvent);

    await waitUntilValue(fixture);
    fixture.detectChanges();

    expect(fixture.componentInstance.value()).toBe('@prefix ex: <http://example.com/> .');
  });

  it('reads a file picked via the file dialog', async () => {
    const fixture = TestBed.createComponent(ShaclDocumentField);
    fixture.componentRef.setInput('value', '');
    fixture.detectChanges();

    const file = new File(['@prefix ex: <http://example.com/> .'], 'shape.ttl', {
      type: 'text/turtle',
    });
    const input: HTMLInputElement = fixture.nativeElement.querySelector(
      '.shacl-document-field__file-input',
    );
    Object.defineProperty(input, 'files', { value: fileList(file), configurable: true });
    input.dispatchEvent(new Event('change'));

    await waitUntilValue(fixture);
    fixture.detectChanges();

    expect(fixture.componentInstance.value()).toBe('@prefix ex: <http://example.com/> .');
  });
});
