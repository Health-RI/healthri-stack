import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { CatalogLeaveDialog } from './catalog-leave-dialog';

describe('CatalogLeaveDialog', () => {
  beforeEach(() => {
    // jsdom does not implement the modal dialog: stand in for what it does to `open`.
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  });

  async function render(open: boolean): Promise<ComponentFixture<CatalogLeaveDialog>> {
    const fixture = TestBed.createComponent(CatalogLeaveDialog);
    fixture.componentRef.setInput('open', open);
    await fixture.whenStable();
    return fixture;
  }

  const dialog = (fixture: ComponentFixture<CatalogLeaveDialog>) =>
    (fixture.nativeElement as HTMLElement).querySelector('dialog') as HTMLDialogElement;

  function press(fixture: ComponentFixture<CatalogLeaveDialog>, name: string): void {
    Array.from(dialog(fixture).querySelectorAll('button'))
      .find((candidate) => candidate.textContent.trim() === name)
      ?.click();
  }

  it('is closed until the question is asked, and opens in the page when it is', async () => {
    const fixture = await render(false);
    expect(dialog(fixture).open).toBe(false);

    fixture.componentRef.setInput('open', true);
    await fixture.whenStable();

    expect(dialog(fixture).open).toBe(true);
    expect(dialog(fixture).textContent).toContain('Leave without saving?');
    expect(dialog(fixture).textContent).toContain('those changes are lost');
  });

  it('says to stay when the person keeps editing', async () => {
    const fixture = await render(true);
    const stay = jest.fn();
    const leave = jest.fn();
    fixture.componentInstance.stay.subscribe(stay);
    fixture.componentInstance.leave.subscribe(leave);

    press(fixture, 'Keep editing');

    expect(stay).toHaveBeenCalledTimes(1);
    expect(leave).not.toHaveBeenCalled();
  });

  it('says to leave only when the person chooses to lose what they typed', async () => {
    const fixture = await render(true);
    const stay = jest.fn();
    const leave = jest.fn();
    fixture.componentInstance.stay.subscribe(stay);
    fixture.componentInstance.leave.subscribe(leave);

    press(fixture, 'Leave without saving');

    expect(leave).toHaveBeenCalledTimes(1);
    expect(stay).not.toHaveBeenCalled();
  });

  it('counts Escape, which closes a modal dialog by itself, as staying', async () => {
    const fixture = await render(true);
    const stay = jest.fn();
    fixture.componentInstance.stay.subscribe(stay);

    dialog(fixture).dispatchEvent(new Event('close'));

    expect(stay).toHaveBeenCalledTimes(1);
  });

  it('says nothing when the page closes it after an answer', async () => {
    const fixture = await render(true);
    const stay = jest.fn();
    fixture.componentInstance.stay.subscribe(stay);

    fixture.componentRef.setInput('open', false);
    await fixture.whenStable();

    expect(dialog(fixture).open).toBe(false);
    expect(stay).not.toHaveBeenCalled();
  });
});
