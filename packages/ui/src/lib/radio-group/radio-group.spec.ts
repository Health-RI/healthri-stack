import { TestBed } from '@angular/core/testing';
import { RadioGroup, type RadioOption } from './radio-group';

const OPTIONS: readonly RadioOption[] = [
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
];

function setup(inputs: Record<string, unknown> = {}) {
  const fixture = TestBed.createComponent(RadioGroup);
  fixture.componentRef.setInput('legend', 'Do you have a DMP?');
  fixture.componentRef.setInput('options', OPTIONS);
  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }
  fixture.detectChanges();
  const radios = Array.from(
    fixture.nativeElement.querySelectorAll('input[type=radio]'),
  ) as HTMLInputElement[];
  return { fixture, radios };
}

describe('RadioGroup', () => {
  it('renders the legend and one native radio per option, sharing a name', () => {
    const { fixture, radios } = setup();
    expect(fixture.nativeElement.querySelector('legend').textContent).toContain(
      'Do you have a DMP?',
    );
    expect(radios.map((radio) => radio.value)).toEqual(['yes', 'no']);
    expect(new Set(radios.map((radio) => radio.name)).size).toBe(1);
    expect(radios[0].name).not.toBe('');
  });

  it('labels each radio with its option text', () => {
    const { fixture } = setup();
    const labels = Array.from(
      fixture.nativeElement.querySelectorAll('label'),
    ) as HTMLLabelElement[];
    expect(labels.map((label) => label.textContent?.trim())).toEqual(['Yes', 'No']);
  });

  it('checks the option matching value, and none while it is null', () => {
    const { radios } = setup({ value: 'no' });
    expect(radios.map((radio) => radio.checked)).toEqual([false, true]);

    const empty = setup();
    expect(empty.radios.map((radio) => radio.checked)).toEqual([false, false]);
  });

  it('emits the picked option, and leaves checking it to the consumer', () => {
    const { fixture, radios } = setup();
    const emitted: string[] = [];
    fixture.componentInstance.valueChange.subscribe((value) => emitted.push(value));

    radios[1].dispatchEvent(new Event('change'));
    expect(emitted).toEqual(['no']);
  });

  it('marks the radios required and shows an asterisk only when required', () => {
    const { fixture, radios } = setup({ required: true });
    expect(radios.every((radio) => radio.required)).toBe(true);
    expect(fixture.nativeElement.querySelector('legend [aria-hidden=true]')).not.toBeNull();

    const optional = setup();
    expect(optional.radios.some((radio) => radio.required)).toBe(false);
    expect(optional.fixture.nativeElement.querySelector('legend [aria-hidden=true]')).toBeNull();
  });

  it('disables every radio through the fieldset', () => {
    const { fixture, radios } = setup({ disabled: true });
    expect(fixture.nativeElement.querySelector('fieldset').disabled).toBe(true);
    expect(radios.every((radio) => radio.matches(':disabled'))).toBe(true);
  });

  it('describes the group by its hint and error, and flags the radios invalid', () => {
    const { fixture, radios } = setup({ hint: 'See the DMP guide.', error: 'Pick an answer.' });
    const hint = fixture.nativeElement.querySelector('.field-hint') as HTMLElement;
    const error = fixture.nativeElement.querySelector('.field-error') as HTMLElement;

    expect(error.getAttribute('role')).toBe('alert');
    expect(fixture.nativeElement.querySelector('fieldset').getAttribute('aria-describedby')).toBe(
      `${hint.id} ${error.id}`,
    );
    expect(radios.every((radio) => radio.getAttribute('aria-invalid') === 'true')).toBe(true);
  });
});
