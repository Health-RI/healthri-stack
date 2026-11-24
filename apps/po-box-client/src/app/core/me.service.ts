import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { ConfigService } from './config.service';
import type { Me } from './me.model';

@Service()
export class MeService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  get(): Observable<Me> {
    return this.http.get<Me>(`${this.config.apiBaseUrl}/api/me`);
  }
}
