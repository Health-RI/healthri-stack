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
 * The team's difficulty matrix: which story points a story can have and how many moving parts each
 * stands for. The server owns it (a committed file, `GET /api/difficulty-matrix`), so no value or
 * range is written here; this turns it into what the picker and its explanation show.
 */
@Service()
export class DifficultyMatrixService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  /** Every level of the matrix, from the fewest points to the most. */
  list(): Observable<DifficultyLevel[]> {
    return this.http.get<DifficultyLevel[]>(`${this.config.apiBaseUrl}/api/difficulty-matrix`);
  }

  /** How a level reads in the picker: just its points, such as "3". */
  label(level: DifficultyLevel): string {
    return String(level.points);
  }

  /**
   * The moving parts a level stands for, as a person reads them: "1", "4–5", or "14 or more" for
   * the highest level, which has no upper end.
   */
  movingPartsLabel(level: DifficultyLevel): string {
    const { min, max } = level.moving_parts;
    if (max === undefined || max === null) {
      return `${min} or more`;
    }
    return min === max ? String(min) : `${min}–${max}`;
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
    return [...options, { value: current, label: `${current} (not in the difficulty matrix)` }];
  }
}
