import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { CatalogEntry } from '../../core/catalog.model';
import { CatalogRemoveDialog } from './catalog-remove-dialog';

const entry: CatalogEntry = {
  id: 'catalogue',
  name: 'Catalogue',
  summary: 's',
  description: 'd',
  kind: 'project',
  jira_projects: [{ project_key: 'CAT' }],
  repositories: [],
};

describe('CatalogRemoveDialog', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
  });

  beforeAll(() => {
    // jsdom does not implement the modal dialog: stand in for what it does to `open`.
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  });

  async function render(value: CatalogEntry | null) {
    const fixture = TestBed.createComponent(CatalogRemoveDialog);
    fixture.componentRef.setInput('entry', value);
    await fixture.whenStable();
    return fixture;
  }

  function dialogOf(fixture: { nativeElement: unknown }): HTMLDialogElement {
    return (fixture.nativeElement as HTMLElement).querySelector('dialog') as HTMLDialogElement;
  }

  function button(fixture: { nativeElement: unknown }, name: RegExp): HTMLButtonElement {
    const found = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
    ).find((candidate) => name.test(candidate.textContent.trim()));
    if (!found) {
      throw new Error(`no button ${name.source}`);
    }
    return found;
  }

  it('is closed while there is nothing to remove', async () => {
    const fixture = await render(null);

    expect(dialogOf(fixture).open).toBe(false);
  });

  it('names what will be removed and says what that does and does not do', async () => {
    const fixture = await render(entry);

    const text = dialogOf(fixture).textContent;
    expect(dialogOf(fixture).open).toBe(true);
    expect(text).toContain('Remove Catalogue?');
    expect(text).toContain('project');
    expect(text).toContain("Conversations stored in people's browsers for it will no longer open");
    expect(text).toContain('Tickets already created in Jira are not affected');
  });

  it('calls a product a repository', async () => {
    const fixture = await render({ ...entry, kind: 'product' });

    expect(dialogOf(fixture).textContent).toContain('the repository');
  });

  function typeName(fixture: { nativeElement: unknown }, text: string): void {
    const input = (fixture.nativeElement as HTMLElement).querySelector('input') as HTMLInputElement;
    input.value = text;
    input.dispatchEvent(new Event('input'));
  }

  it('asks for the name to be typed, and says how', async () => {
    const fixture = await render(entry);

    const label = dialogOf(fixture).querySelector('label')?.textContent;
    expect(label).toContain('Type Catalogue to confirm');
    expect(dialogOf(fixture).querySelector('.field-hint')?.textContent).toContain('exactly');
  });

  it('keeps Remove off until the name is typed exactly', async () => {
    const fixture = await render(entry);
    const remove = () => button(fixture, /^Remove Catalogue$/);

    expect(remove().disabled).toBe(true);
    for (const wrong of ['catalogue', 'Catalogue ', 'Catalog', 'CATALOGUE']) {
      typeName(fixture, wrong);
      await fixture.whenStable();
      expect(remove().disabled).toBe(true);
    }

    typeName(fixture, 'Catalogue');
    await fixture.whenStable();
    expect(remove().disabled).toBe(false);

    typeName(fixture, 'Catalogu');
    await fixture.whenStable();
    expect(remove().disabled).toBe(true);
  });

  it('does not say it is confirmed for a click on Remove while the name does not match', async () => {
    const fixture = await render(entry);
    const confirmed = jest.fn();
    fixture.componentInstance.confirmed.subscribe(confirmed);
    typeName(fixture, 'catalogue');
    await fixture.whenStable();

    button(fixture, /^Remove Catalogue$/).click();

    expect(confirmed).not.toHaveBeenCalled();
  });

  it('says it is confirmed when Remove is pressed with the name typed, and leaves closing it to the page', async () => {
    const fixture = await render(entry);
    const confirmed = jest.fn();
    const cancelled = jest.fn();
    fixture.componentInstance.confirmed.subscribe(confirmed);
    fixture.componentInstance.cancelled.subscribe(cancelled);
    typeName(fixture, 'Catalogue');
    await fixture.whenStable();

    button(fixture, /^Remove Catalogue$/).click();

    expect(confirmed).toHaveBeenCalledTimes(1);
    expect(cancelled).not.toHaveBeenCalled();
  });

  it('starts empty again when it is opened for something else, so one typed name never carries over', async () => {
    const fixture = await render(entry);
    typeName(fixture, 'Catalogue');
    await fixture.whenStable();

    fixture.componentRef.setInput('entry', { ...entry, id: 'tool', name: 'Tool' });
    await fixture.whenStable();

    const input = dialogOf(fixture).querySelector('input') as HTMLInputElement;
    expect(input.value).toBe('');
    expect(button(fixture, /^Remove Tool$/).disabled).toBe(true);
  });

  it('says it is cancelled, and removes nothing, when Cancel is pressed', async () => {
    const fixture = await render(entry);
    const confirmed = jest.fn();
    const cancelled = jest.fn();
    fixture.componentInstance.confirmed.subscribe(confirmed);
    fixture.componentInstance.cancelled.subscribe(cancelled);

    button(fixture, /Cancel/).click();

    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(confirmed).not.toHaveBeenCalled();
  });

  it('does not say it is cancelled when the page closes it after a removal', async () => {
    const fixture = await render(entry);
    const cancelled = jest.fn();
    fixture.componentInstance.cancelled.subscribe(cancelled);

    fixture.componentRef.setInput('entry', null);
    await fixture.whenStable();

    expect(dialogOf(fixture).open).toBe(false);
    expect(cancelled).not.toHaveBeenCalled();
  });
});
