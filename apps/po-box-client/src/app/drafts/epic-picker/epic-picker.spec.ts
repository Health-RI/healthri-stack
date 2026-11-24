import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import type { EpicPage, EpicView } from '../../core/chat.model';
import { EpicService } from '../../core/epic.service';
import { EpicPicker } from './epic-picker';

const page: EpicPage = {
  items: [
    { key: 'IMPL-1', summary: 'Metadata automation' },
    { key: 'IMPL-2', summary: 'XNAT to FAIR Data Point' },
  ],
  total: 14,
  page: 1,
  page_size: 10,
};

describe('EpicPicker', () => {
  let list: jest.Mock;

  function render() {
    list = jest.fn(() => of(page));
    TestBed.configureTestingModule({ providers: [{ provide: EpicService, useValue: { list } }] });
    const fixture = TestBed.createComponent(EpicPicker);
    fixture.componentRef.setInput('productId', 'alpha');
    fixture.detectChanges();
    return fixture;
  }

  it("shows one short page of the product's open epics and how many there are", async () => {
    const fixture = render();
    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent;
    expect(text).toContain('IMPL-1');
    expect(text).toContain('XNAT to FAIR Data Point');
    expect(text).toContain('Showing 2 of 14');
    expect(list).toHaveBeenCalledWith('alpha', { text: '', pageSize: 10 });
  });

  it('emits the epic the person clicks', async () => {
    const fixture = render();
    await fixture.whenStable();
    fixture.detectChanges();
    const chosen: EpicView[] = [];
    fixture.componentInstance.chosen.subscribe((epic) => chosen.push(epic));

    const second = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')][1];
    second.click();

    expect(chosen).toEqual([{ key: 'IMPL-2', summary: 'XNAT to FAIR Data Point' }]);
  });
});
