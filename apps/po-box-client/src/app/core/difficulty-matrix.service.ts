import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type { DifficultyLevel } from './chat.model';
import { ConfigService } from './config.service';

/** One choice in the story-points picker. */
export interface PointsOption {
  value: number;
  label: string;
}

/**
 * The team's difficulty matrix: which story points a story can have and what each stands for. The
 * server owns it (a committed file, `GET /api/difficulty-matrix`), so no value or time is written
 * here; this turns it into what the picker shows.
 */
@Service()
export class DifficultyMatrixService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  /** Every level of the matrix, from the fewest points to the most. */
  list(): Observable<DifficultyLevel[]> {
    return this.http.get<DifficultyLevel[]>(`${this.config.apiBaseUrl}/api/difficulty-matrix`);
  }

  /** How a level reads: the points and the time they stand for, such as "3 points (1 day)". */
  label(level: DifficultyLevel): string {
    return `${pointsText(level.points)} (${level.effort})`;
  }

  /**
   * The choices for a story whose points are `current`: one per level, and, when `current` is not
   * a level any more (the matrix changed after the draft was made), that value too, saying so, so
   * the picker never shows a value the draft does not have.
   */
  options(levels: readonly DifficultyLevel[], current: number | undefined): PointsOption[] {
    const options = levels.map((level) => ({ value: level.points, label: this.label(level) }));
    if (current === undefined || levels.some((level) => level.points === current)) {
      return options;
    }
    return [
      ...options,
      { value: current, label: `${pointsText(current)} (not in the difficulty matrix)` },
    ];
  }
}

function pointsText(points: number): string {
  return `${points} ${points === 1 ? 'point' : 'points'}`;
}
