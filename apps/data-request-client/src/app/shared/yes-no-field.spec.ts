import { TestBed } from '@angular/core/testing';
import { YesNoField } from './yes-no-field';

function setup(value: boolean | null = null) {
  const fixture = TestBed.createComponent(YesNoField);
  fixture.componentRef.setInput('legend', 'Do you have a DMP?');
  fixture.componentRef.setInput('value', value);
  fixture.detectChanges();
  const emitted: boolean[] = [];
  fixture.componentInstance.valueChange.subscribe((answer) => emitted.push(answer));
  const radios = Array.from(
    (fixture.nativeElement as HTMLElement).querySelectorAll('input[type=radio]'),
  ) as HTMLInputElement[];
  return { fixture, radios, emitted };
}

describe('YesNoField', () => {
  it('offers Yes and No under the question', () => {
    const { fixture, radios } = setup();
    expect((fixture.nativeElement as HTMLElement).querySelector('legend')?.textContent).toContain(
      'Do you have a DMP?',
    );
    expect(radios.map((radio) => radio.parentElement?.textContent?.trim())).toEqual(['Yes', 'No']);
  });

  it('checks neither while unanswered, and the matching one once answered', () => {
    expect(setup(null).radios.map((radio) => radio.checked)).toEqual([false, false]);
    expect(setup(true).radios.map((radio) => radio.checked)).toEqual([true, false]);
    expect(setup(false).radios.map((radio) => radio.checked)).toEqual([false, true]);
  });

  it('emits a boolean, not the words', () => {
    const { radios, emitted } = setup();
    radios[0].dispatchEvent(new Event('change'));
    radios[1].dispatchEvent(new Event('change'));
    expect(emitted).toEqual([true, false]);
  });
});
