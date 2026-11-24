import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { SchemaRelease } from './schema-release';

const schemaId = '11111111-1111-1111-1111-111111111111';
const schemaUrl = `${environment.apiBaseUrl}/api/metadata-schemas/${schemaId}`;
const versionsUrl = `${schemaUrl}/versions`;
const compatibilityUrl = `${schemaUrl}/draft/compatibility`;

const noImpact = {
  checked_against_version_id: null,
  total_checked: 0,
  still_conforming: 0,
  per_version: [],
  regressions: [],
};

const breakingImpact = {
  checked_against_version_id: '22222222-2222-2222-2222-222222222222',
  total_checked: 2,
  still_conforming: 1,
  regressions: [
    {
      resource_id: '33333333-3333-3333-3333-333333333333',
      resource_title: 'Cohort A',
      linked_version: '1.0.0',
      violations: [],
    },
  ],
  per_version: [
    { version: '1.1.0', checked: 1, would_conform: 1 },
    { version: '1.0.0', checked: 1, would_conform: 0 },
  ],
  diff: { added: ['<urn:a> <urn:p> "new" .'], removed: ['<urn:a> <urn:p> "old" .'] },
};

function setNewVersion(fixture: { nativeElement: HTMLElement }, value: string): void {
  const input = fixture.nativeElement.querySelector('input[type="text"]') as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

function buttonNames(fixture: { nativeElement: HTMLElement }): (string | undefined)[] {
  return Array.from(fixture.nativeElement.querySelectorAll('button'), (b) => b.textContent?.trim());
}

function clickButton(fixture: { nativeElement: HTMLElement }, name: string): void {
  const buttons = Array.from(
    fixture.nativeElement.querySelectorAll('button'),
  ) as HTMLButtonElement[];
  buttons.find((candidate) => candidate.textContent?.trim() === name)?.click();
}

describe('SchemaRelease', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SchemaRelease],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  async function create(report: unknown, blockedReason: string | null = null) {
    const fixture = TestBed.createComponent(SchemaRelease);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('blockedReason', blockedReason);
    fixture.detectChanges();
    httpMock.expectOne(compatibilityUrl).flush(report);
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('shows the compatibility report', async () => {
    const fixture = await create(breakingImpact);

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('1 of 2 records on any version of this schema would conform to it');
    expect(text).toContain('On v1.1.0: 1 of 1');
    expect(text).toContain('On v1.0.0: 0 of 1');
    expect(text).toContain('1 record would stop conforming');
    expect(text).toContain('Cohort A');
    expect(text).toContain('(on v1.0.0)');
    expect(text).toContain('Releasing changes no record');
    expect(text).toContain('Changes since the current latest version');
    expect(text).toContain('"new"');
    expect(text).toContain('"old"');
  });

  it('releases nothing until the release is confirmed', async () => {
    const fixture = await create(breakingImpact);
    const released = jest.fn();
    fixture.componentInstance.released.subscribe(released);

    setNewVersion(fixture, '1.1.0');
    fixture.detectChanges();
    clickButton(fixture, 'Release version');
    fixture.detectChanges();

    httpMock.expectNone(versionsUrl);
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Release version 1.1.0?');
    expect(text).toContain('cannot be undone');
    expect(text).toContain('1 record will stop conforming to it.');
    expect(buttonNames(fixture)).toEqual(['Confirm release', 'Cancel']);

    clickButton(fixture, 'Confirm release');
    const request = httpMock.expectOne(versionsUrl);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ version: '1.1.0' });
    request.flush(
      { id: '44444444-4444-4444-4444-444444444444', version: '1.1.0' },
      { status: 201, statusText: 'Created' },
    );

    expect(released).toHaveBeenCalledWith('1.1.0');
  });

  it('goes back to the form without releasing when the confirmation is cancelled', async () => {
    const fixture = await create(noImpact);

    setNewVersion(fixture, '1.0.0');
    fixture.detectChanges();
    clickButton(fixture, 'Release version');
    fixture.detectChanges();
    clickButton(fixture, 'Cancel');
    fixture.detectChanges();

    httpMock.expectNone(versionsUrl);
    expect(buttonNames(fixture)).toEqual(['Release version']);
  });

  it('does not say records break when none would', async () => {
    const fixture = await create(noImpact);

    setNewVersion(fixture, '1.0.0');
    fixture.detectChanges();
    clickButton(fixture, 'Release version');
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain(
      'will stop conforming',
    );
  });

  it('asks again when the version is changed after the confirmation appeared', async () => {
    const fixture = await create(noImpact);

    setNewVersion(fixture, '1.0.0');
    fixture.detectChanges();
    clickButton(fixture, 'Release version');
    fixture.detectChanges();
    setNewVersion(fixture, '2.0.0');
    fixture.detectChanges();

    expect(buttonNames(fixture)).toEqual(['Release version']);
  });

  it('rejects an empty version string client-side, without any request', async () => {
    const fixture = await create(noImpact);

    clickButton(fixture, 'Release version');
    fixture.detectChanges();

    httpMock.expectNone(versionsUrl);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Enter a version number before releasing.',
    );
    expect(buttonNames(fixture)).toEqual(['Release version']);
  });

  it("shows the server's own error message for an invalid version", async () => {
    const fixture = await create(noImpact);

    setNewVersion(fixture, 'not-a-version');
    fixture.detectChanges();
    clickButton(fixture, 'Release version');
    fixture.detectChanges();
    clickButton(fixture, 'Confirm release');

    httpMock
      .expectOne(versionsUrl)
      .flush(
        { error: 'invalid request: invalid version: unexpected character' },
        { status: 400, statusText: 'Bad Request' },
      );
    await fixture.whenStable();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'invalid request: invalid version: unexpected character',
    );
    expect(buttonNames(fixture)).toEqual(['Release version']);
  });

  it('cannot be released while the draft has edits that are not saved', async () => {
    const fixture = await create(noImpact, 'Save your changes before releasing.');

    const button = Array.from(fixture.nativeElement.querySelectorAll('button')).find(
      (candidate) => (candidate as HTMLButtonElement).textContent?.trim() === 'Release version',
    ) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Save your changes before releasing.',
    );
  });
});
