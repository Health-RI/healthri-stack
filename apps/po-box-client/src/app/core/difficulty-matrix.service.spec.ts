import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { DifficultyLevel } from './chat.model';
import { ConfigService } from './config.service';
import { DifficultyMatrixService } from './difficulty-matrix.service';

const levels: DifficultyLevel[] = [
  { points: 1, effort: '2 hours' },
  { points: 3, effort: '1 day' },
  { points: 7, effort: '4 days' },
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

  it('labels a level with its points and the time they stand for, one point in the singular', () => {
    expect(service.label(levels[0])).toBe('1 point (2 hours)');
    expect(service.label(levels[1])).toBe('3 points (1 day)');
  });

  it('offers one option per level and nothing else when the draft has none or one of them', () => {
    const labels = (current: number | undefined) =>
      service.options(levels, current).map((option) => option.label);
    const expected = ['1 point (2 hours)', '3 points (1 day)', '7 points (4 days)'];

    expect(labels(undefined)).toEqual(expected);
    expect(labels(3)).toEqual(expected);
  });

  it('adds the draft’s own value, saying it is not in the matrix, when the matrix no longer has it', () => {
    const options = service.options(levels, 4);

    expect(options.map((option) => option.value)).toEqual([1, 3, 7, 4]);
    expect(options[3].label).toBe('4 points (not in the difficulty matrix)');
  });
});
