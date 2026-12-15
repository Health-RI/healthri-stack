import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type { PointValue } from './chat.model';
import { ConfigService } from './config.service';

/** One choice in the story-points picker. */
export interface PointsOption {
  value: number;
  label: string;
}

/**
 * The story points a story can have. The server owns the difficulty matrix (a committed file) and
 * sends only its point values (`GET /api/difficulty-matrix`); how many moving parts each stands for
 * stays on the server. This turns the values into what the picker shows.
 */
@Service()
export class DifficultyMatrixService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  /** Every level of the matrix, from the fewest points to the most. */
  list(): Observable<PointValue[]> {
    return this.http.get<PointValue[]>(`${this.config.apiBaseUrl}/api/difficulty-matrix`);
  }

  /** How a level reads in the picker: just its points, such as "3". */
  label(level: PointValue): string {
    return String(level.points);
  }

  /**
   * The choices for a story whose points are `current`: one per level, and, when `current` is not
   * a level any more (the matrix changed after the draft was made), that value too, saying so, so
   * the picker never shows a value the draft does not have.
   */
  options(levels: readonly PointValue[], current: number | undefined): PointsOption[] {
    const options = levels.map((level) => ({ value: level.points, label: this.label(level) }));
    if (current === undefined || levels.some((level) => level.points === current)) {
      return options;
    }
    return [...options, { value: current, label: `${current} (not in the difficulty matrix)` }];
  }
}
