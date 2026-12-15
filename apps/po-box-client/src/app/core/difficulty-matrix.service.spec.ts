import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { DifficultyLevel } from './chat.model';
import { ConfigService } from './config.service';
import { DifficultyMatrixService } from './difficulty-matrix.service';

const levels: DifficultyLevel[] = [
  { points: 1, moving_parts: { min: 1, max: 1 } },
  { points: 3, moving_parts: { min: 2, max: 3 } },
  { points: 7, moving_parts: { min: 4, max: null } },
];

describe('DifficultyMatrixService', () => {
  let http: HttpTestingController;
  let service: DifficultyMatrixService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(DifficultyMatrixService);
  });

  afterEach(() => {
    http.verify();
  });

  it("asks the server for the matrix and returns it as it came, in the server's order", () => {
    let received: DifficultyLevel[] | undefined;
    service.list().subscribe((list) => (received = list));

    const request = http.expectOne(
      `${TestBed.inject(ConfigService).apiBaseUrl}/api/difficulty-matrix`,
    );
    expect(request.request.method).toBe('GET');
    request.flush(levels);

    expect(received).toEqual(levels);
  });

  it('labels a level in the picker with its points alone', () => {
    expect(service.label(levels[0])).toBe('1');
    expect(service.label(levels[1])).toBe('3');
  });

  it('says the moving parts of a level as one count, a range, or an open end for the highest', () => {
    expect(levels.map((level) => service.movingPartsLabel(level))).toEqual([
      '1',
      '2–3',
      '4 or more',
    ]);
    // The server may leave an absent upper end out rather than send null.
    expect(service.movingPartsLabel({ points: 21, moving_parts: { min: 14 } })).toBe('14 or more');
  });

  it('offers one option per level and nothing else when the draft has none or one of them', () => {
    const labels = (current: number | undefined) =>
      service.options(levels, current).map((option) => option.label);
    const expected = ['1', '3', '7'];

    expect(labels(undefined)).toEqual(expected);
    expect(labels(3)).toEqual(expected);
  });

  it('adds the draft’s own value, saying it is not in the matrix, when the matrix no longer has it', () => {
    const options = service.options(levels, 4);

    expect(options.map((option) => option.value)).toEqual([1, 3, 7, 4]);
    expect(options[3].label).toBe('4 (not in the difficulty matrix)');
  });
});
