import { Service, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import type { Me } from '../core/me.model';
import { MeService } from '../core/me.service';

/**
 * The role names that may change schemas, declared next to the screens they gate rather than
 * centralized (the server's own policy, with the same names, is `schema_policy.rs`). They only
 * decide whether a control is *shown*; the server refuses the change with a 403 regardless.
 */
const ROLE_SCHEMA_CURATOR = 'schema-curator';
const ROLE_ADMIN = 'admin';

/** Whether `me` may create schemas, edit their drafts and release versions. */
export function mayChangeSchemas(me: Me | undefined): boolean {
  return (
    me !== undefined && (me.roles.includes(ROLE_SCHEMA_CURATOR) || me.roles.includes(ROLE_ADMIN))
  );
}

/** What the signed-in person may do with schemas, for showing only the controls that will work. */
@Service()
export class SchemaPermissions {
  private readonly meService = inject(MeService);
  private readonly me = rxResource({ stream: () => this.meService.get() });

  /** False until who is signed in is known, so a control never appears and then goes away. */
  readonly canChange = computed(() => mayChangeSchemas(this.me.value() ?? undefined));
}
