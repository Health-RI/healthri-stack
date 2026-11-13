import { TestBed } from '@angular/core/testing';
import { PageSize } from './page-size';

function setup(size = 25) {
  const fixture = TestBed.createComponent(PageSize);
  fixture.componentRef.setInput('label', 'Per page');
  fixture.componentRef.setInput('sizes', [10, 25, 50]);
  fixture.componentRef.setInput('size', size);
  const emitted: number[] = [];
  fixture.componentInstance.sizeChange.subscribe((value) => emitted.push(value));
  fixture.detectChanges();
  const select = (fixture.nativeElement as HTMLElement).querySelector('select');
  if (select === null) {
    throw new Error('no select rendered');
  }
  return { fixture, select, emitted };
}

describe('PageSize', () => {
  it('labels the select by its label alone, not by its options', () => {
    const { fixture, select } = setup();
    const label = (fixture.nativeElement as HTMLElement).querySelector('label');
    expect(label?.textContent.trim()).toBe('Per page');
    expect(label?.getAttribute('for')).toBe(select.id);
  });

  it('offers each size with the current one selected', () => {
    const { select } = setup(50);
    expect(Array.from(select.options, (option) => option.value)).toEqual(['10', '25', '50']);
    expect(select.value).toBe('50');
  });

  it('emits the chosen size as a number', () => {
    const { select, emitted } = setup();
    select.value = '10';
    select.dispatchEvent(new Event('change'));
    expect(emitted).toEqual([10]);
  });

  it('gives each instance its own id', () => {
    const first = setup().select.id;
    const second = setup().select.id;
    expect(first).not.toBe(second);
  });
});
