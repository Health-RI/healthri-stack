# Access Control: Remaining Work

The tracker for the [access control and sharing concept](index.md). The steps are in dependency
order and each is one pull request. The first three change nothing a user sees. They make the
current rules explicit and the token check complete, so sharing can be built on them safely.

??? danger "1. Complete the token check and the identity"
    - Every server reads `KEYCLOAK_AUDIENCE` with `.ok()`, and `keycloak-auth` skips the audience
      check when it is `None`. Make the audience required configuration, read with `.context(…)?`
      like every other setting, and remove the `Option` from `KeycloakConfig`. A token issued for
      one app is then refused by every other.
    - Add `email_verified` to `auth_core::Principal`, read from Keycloak's `email_verified` claim in
      `keycloak-auth`. Accepting an invitation (step 4) depends on it.

    **Location:** `crates/keycloak-auth/src/lib.rs`, `crates/auth-core/src/lib.rs`, `apps/*-server/src/main.rs`
    **Status:** Planned

??? danger "2. The `access` crate"
    A new crate next to `auth-core`, with pure functions only and no database or HTTP:

    - the trait a service implements per kind of resource (its actions, its record roles, which
      role permits which action, which global role overrides);
    - `decide(principal, action, access) -> Allow | Forbidden | NotFound`;
    - `permissions(principal, access)`;
    - the sharing rules: no escalation, never remove the last owner, when an invitation may be
      accepted.

    Ships with the table-driven matrix tests from the concept.

    **Location:** `crates/access/`
    **Status:** Planned

??? danger "3. FAIR Data Point on the crate"
    No visible change yet:

    - a `resource_grants` migration, with each record's `owner_subject` backfilled as its `owner`
      grant;
    - `authorize_edit` and `may_read` replaced by `access::decide`, inside the existing
      `FOR UPDATE` transactions, with the grants read in a statement after the lock;
    - `link_schema` and `unlink_schema` moved into one transaction that locks the record, like
      `update` (today they check without a lock and write in two separate statements);
    - the fixed `r.state = 'published'` in the list and facet queries replaced by the visibility
      condition, and `COUNT(*)`, the page and `fetch_links` run in one `REPEATABLE READ READ ONLY`
      transaction so the total and the page agree;
    - `permissions` added to the record DTOs, so the generated client types carry it, and
      `resource-detail.ts`'s copy of `authorize_edit` (`canEdit`) replaced by it.

    For an anonymous caller and for anyone without grants the lists return exactly what they return
    today, which the existing e2e suite checks.

    **Location:** `apps/fair-data-point-server/migrations/`, `apps/fair-data-point-server/src/resources.rs`, `apps/fair-data-point-client/src/app/resources/resource-detail/`
    **Status:** Planned

??? danger "4. Sharing by invitation"
    The FAIR Data Point has no list of users to pick from, so every share starts as an invitation,
    also for someone who already has an account.

    - The `invitations` and `outbox` tables.
    - An invitation and its email are written in one transaction; a sender delivers the email after
      commit.
    - Accepting needs a signed-in user whose verified email matches the invitation, and the link
      works only once.
    - On acceptance the email address is removed and only the `sub` is kept.
    - A sharing dialog on the record page, shown only when `permissions` contains `share`.
    - E2E coverage: invite a second seeded user, accept as that user, edit, and see a wrong-email
      acceptance refused.

    **Location:** `apps/fair-data-point-server/`, `apps/fair-data-point-client/src/app/resources/`, `apps/fair-data-point-client/e2e/`
    **Status:** Planned

??? danger "5. Managing access"
    - Grant endpoints: list who has access, change a role or an expiry, revoke, and leave a record
      yourself.
    - Each one locks the record and writes an `access_events` row in the same transaction, and the
      last owner can never be removed.
    - The same dialog lists the people with access, by display name, to someone who may share.
    - E2E coverage: revoke, then check that the next edit is refused.

    **Location:** `apps/fair-data-point-server/src/`, `apps/fair-data-point-client/src/app/resources/`, `apps/fair-data-point-client/e2e/`
    **Status:** Planned

??? note "6. Co-applicants in the data request service"
    The same crate decides; the grants live in Dataverse, changed in one `$batch` changeset.
    Waiting on [open question 3](index.md#open-questions) and on the request process being settled
    with Health-RI.

    **Location:** `apps/data-request-server/`, `crates/dataverse/`
    **Status:** Decision needed
