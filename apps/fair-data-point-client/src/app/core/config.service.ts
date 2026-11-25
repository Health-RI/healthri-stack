import { inject, Service } from '@angular/core';
import { RUNTIME_CONFIG } from './runtime-config';

/**
 * Where components and services read an environment-specific value from. The values come from
 * `config.json` (see `runtime-config.ts`); nothing else injects `RUNTIME_CONFIG`, keeping every
 * deployment-specific value behind this one seam.
 */
@Service()
export class ConfigService {
  readonly apiBaseUrl = inject(RUNTIME_CONFIG).apiBaseUrl;
}
