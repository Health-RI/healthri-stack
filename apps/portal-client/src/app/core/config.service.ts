import { Service } from '@angular/core';
import { environment } from '../../environments/environment';

/**
 * The only place allowed to reference `environment` directly, besides `app.config.ts` — that
 * file wires Angular's providers (Keycloak config, the bearer-token interceptor's URL pattern)
 * before the injector exists, so it can't go through DI at all. Everywhere else should inject
 * `ConfigService` instead of importing `environment`, keeping every environment-specific value
 * behind one seam.
 */
@Service()
export class ConfigService {
  readonly apiBaseUrl = environment.apiBaseUrl;
}
