# FAIR Data Point Audit Log Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record who changed what in the FAIR Data Point and when, and let admins read it.

**Architecture:**

- A new `audit` module in `fair-data-point-server` owns two tables, `users` and `audit_entries`.
- Every write handler calls `audit::record` inside its own transaction, and `audit::record_refused`
  on its own connection when the write is refused with a `403`.
- A new `audit_log` module serves the admin-only paged list.
- A background task purges old entries.
- The Angular client gets an admin-only `/admin/audit-log` page over that endpoint.

**Tech Stack:** Rust 1.98 (axum 0.8, sqlx 0.9 runtime queries, utoipa 5), Postgres 18, Angular 22
(signals, `rxResource`, `@health-ri/ui`), Playwright.

**Spec:** `docs/superpowers/specs/2026-11-24-fdp-audit-log-design.md`

## Global Constraints

- **Errors:** no `unwrap`/`expect` outside `#[cfg(test)]` and `tests/`. Clippy pedantic and nursery
  must be clean with `-D warnings`, and every `#[allow]` carries a one-line reason.
- **Config:** every value comes from configuration. `AUDIT_LOG_RETENTION_DAYS` is required and read
  with `.context(..)?`; there is no fallback in code.
- **No magic strings:**
  - action, outcome and record-kind names exist once, as Rust enums with `as_str`;
  - the role name is a module-local `const ROLE_ADMIN: &str = "admin"`;
  - client role and route names are constants next to their feature.
- **Never logged or returned:** a field's old or new value, an email, a token or claims. `tracing`
  lines name no person.
- **Paging:** every list uses `paging::PageQuery`/`PageRequest` and answers
  `{ items, total, page, page_size }`. The order is total: `occurred_at DESC, id DESC`.
- **Types:** DTOs are defined in Rust only. The client uses `components['schemas'][...]` from the
  regenerated `api-types.ts`.
- **Angular:** separate `.html`/`.scss`/`.ts` files; `@if`/`@for`; `@Service()`; `rxResource`.
  Business logic goes in services, which get their own specs.
- **Dependencies:** no new dependency (none is needed).

## Review Focus

1. **A change that fails after the entry is written must leave no entry:** a SHACL `422`, a triple
   store failure, or a subject IRI that's already taken. The entry rolls back with the change.
   _Pinned by_ `a_rejected_update_writes_no_entry` (Task 3).
2. **An edit that changes nothing a field holds**, such as a whitespace-only Turtle change, is still
   an `updated` entry, with an empty field list, not a missing entry. _Pinned by_
   `an_edit_that_changes_no_field_still_records_an_update` (Task 3).
3. **A person whose Keycloak username changed** shows under the new name on all their old entries,
   with one `users` row, not two. _Pinned by_ `a_renamed_person_keeps_one_user_row` (Task 1).
4. **Date filter edges:** `to` includes the whole of that day (UTC), and `from` after `to` is a
   `400`, not an empty page. _Pinned by_ `the_to_date_includes_its_whole_day` and
   `a_reversed_date_range_is_refused` (Task 5).
5. **Wildcards in a person filter:** `%` or `_` typed into the filter matches literally. _Pinned by_
   `a_person_filter_matches_wildcards_literally` (Task 5).

---

### Task 1: Tables, the `audit` module and the field diff

**Files:**

- Create: `apps/fair-data-point-server/migrations/0012_users_and_audit_log.sql`
- Create: `apps/fair-data-point-server/src/audit.rs`
- Modify: `apps/fair-data-point-server/src/lib.rs` (add `pub mod audit;`)
- Create: `apps/fair-data-point-server/tests/support/mod.rs` (DB harness, used by Tasks 1, 3–6)
- Create: `apps/fair-data-point-server/tests/audit_store.rs`

**Interfaces:**

- **Produces, in `audit.rs`:**
  - Enums, each with `pub const fn as_str(self) -> &'static str`, `FromStr`,
    `Serialize`/`Deserialize` (snake_case) and `ToSchema`:
    - `pub enum AuditAction { ResourceCreated, ResourceDraftCreated, ResourceUpdated,
ResourcePublished, ResourceSchemaLinked, ResourceSchemaUnlinked, SchemaCreated,
SchemaDraftCreated, SchemaDraftUpdated, SchemaDraftDiscarded, SchemaVersionReleased }`
    - `pub enum Outcome { Done, Refused }`
    - `pub enum RecordKind { Resource, Schema }`
  - `pub struct Change { pub action: AuditAction, pub kind: RecordKind, pub record_id: Uuid,
pub record_name: Option<String>, pub changed_fields: Vec<String> }` with
    `Change::new(action, kind, record_id, record_name)` and `.with_changed_fields(Vec<String>)`.
  - `pub async fn record(conn: &mut PgConnection, who: &Principal, change: &Change) -> Result<(), sqlx::Error>`:
    upserts the user, then inserts one entry with outcome `done`.
  - `pub async fn record_refused(db: &PgPool, who: &Principal, change: &Change) -> Result<(), sqlx::Error>`:
    the same, with outcome `refused`, in its own transaction.
  - `pub fn changed_fields(before: &[resource_fields::FieldValue], after: &[resource_fields::FieldValue]) -> Vec<String>`:
    returns the field names whose set of values differs, sorted ascending and without duplicates.
- **Produces, in `tests/support/mod.rs`:**
  - `pub async fn database() -> Option<TestDb>`: reads `FDP_TEST_DATABASE_URL`; returns `None` and
    prints `"FDP_TEST_DATABASE_URL not set; skipping"` when it is unset.
  - `TestDb { pub pool: PgPool, admin: PgPool, schema: String }` with `pub async fn drop(self)`.
  - `pub fn principal(subject: &str, name: &str, roles: &[&str]) -> Principal`.

- [ ] **Step 1: Write the migration.** It creates:
  - `users (id UUID PK DEFAULT gen_random_uuid(), subject TEXT NOT NULL UNIQUE, display_name TEXT,
first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(), last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now())`.
  - `audit_entries (id BIGINT GENERATED ALWAYS AS IDENTITY PK, occurred_at TIMESTAMPTZ NOT NULL
DEFAULT now(), user_id UUID NOT NULL REFERENCES users(id), action TEXT NOT NULL CHECK (action
IN (<the 11 snake_case names>)), outcome TEXT NOT NULL CHECK (outcome IN ('done','refused')),
record_kind TEXT NOT NULL CHECK (record_kind IN ('resource','schema')), record_id UUID NOT NULL,
record_name TEXT, changed_fields TEXT[] NOT NULL DEFAULT '{}')`.
  - Indexes on `(occurred_at DESC, id DESC)`, `(user_id)` and `(record_kind, record_id)`.
  - A `BEFORE UPDATE` trigger on `audit_entries` that raises `'audit entries are append-only'`.
  - A header comment on retention, and on why no values are kept.
- [ ] **Step 2: Write the failing unit tests in `audit.rs`.** Test values are made-up `FieldValue`s.
  - `changed_fields_names_a_field_whose_values_differ`: before `{title: A, license: X}`, after
    `{title: B, license: X}` → `["title"]`.
  - `changed_fields_names_added_and_removed_fields`: before `{title}`, after `{keyword}` →
    `["keyword", "title"]`.
  - `changed_fields_is_empty_for_the_same_values_in_another_order` → `[]`.
  - `every_action_name_is_allowed_by_the_migration`: for every variant,
    `include_str!("../migrations/0012_users_and_audit_log.sql")` contains `'<as_str>'`. Do the same
    for `Outcome` and `RecordKind`.
  - `action_names_round_trip`: `AuditAction::from_str(a.as_str()) == Ok(a)` for every variant.
- [ ] **Step 3: Run** `cargo test -p fair-data-point-server audit::` → FAIL (module missing).
- [ ] **Step 4: Implement `audit.rs`.**
  - `changed_fields`: build a `BTreeMap<&str, BTreeSet<&str>>` per side and compare.
  - User upsert: `INSERT … ON CONFLICT (subject) DO UPDATE SET display_name = EXCLUDED.display_name,
last_seen_at = now() RETURNING id`.
  - Write a module doc (`//!`) on what is kept and why.
- [ ] **Step 5: Run the unit tests** → PASS.
- [ ] **Step 6: Write `tests/support/mod.rs`**, copying the schema-per-test pattern of
      `apps/ncp-sync-server/tests/pg_store.rs` with `sqlx::migrate!("./migrations")`.
- [ ] **Step 7: Write `tests/audit_store.rs`** (each test returns early when `database()` is `None`):
  - `recording_a_change_writes_one_entry_and_one_user`;
  - `a_renamed_person_keeps_one_user_row`: two records as the same subject with names `old` then
    `new` → one `users` row, `display_name = 'new'`, 2 entries;
  - `entries_cannot_be_updated`: an `UPDATE audit_entries …` errors.
- [ ] **Step 8: Run** with
      `FDP_TEST_DATABASE_URL=postgres://fdp:fdp@localhost:5432/fair_data_point cargo test -p fair-data-point-server --test audit_store`
      → PASS. Without the variable, expect PASS with the skip line.
- [ ] **Step 9: Commit:** `feat(fdp): users and append-only audit entries`.

### Task 2: An app harness for handler tests

**Files:**

- Modify: `apps/fair-data-point-server/tests/support/mod.rs`

**Interfaces:**

- **Consumes:** `TestDb` (Task 1); `protected_router`, `open_router` and `AppState` from `lib.rs`.
- **Produces:**
  - `pub fn app(pool: PgPool) -> axum::Router`: the protected and open routers nested at `/api`,
    with an in-memory `TripleStore`, the same `json_errors` layer, and a test layer that inserts a
    `Principal` from the headers `x-test-subject`, `x-test-name` and `x-test-roles`
    (comma-separated). It inserts nothing when `x-test-subject` is absent.
  - `pub async fn send(app: &Router, method: Method, path: &str, who: Option<&Principal>, body: Option<(&str, String)>) -> (StatusCode, String)`,
    where `body` is `(content_type, text)`.
  - `pub async fn entries(pool: &PgPool) -> Vec<(String, String, String, Vec<String>)>`: returns
    `(action, outcome, record_kind, changed_fields)` in id order.

- [ ] **Step 1: Write the harness, and a test `the_harness_serves_me`** in
      `tests/audit_resources.rs`: `GET /api/me` as a test principal → `200` with its `sub`.
- [ ] **Step 2: Run it with the DB var set** → PASS.
- [ ] **Step 3: Commit:** `test(fdp): router harness for audit tests`.

### Task 3: Record every resource change and refusal

**Files:**

- Modify: `apps/fair-data-point-server/src/resources.rs`: `create_with_state`, `update`, `publish`,
  `link_schema`, `unlink_schema`, and a new private helper
  `async fn refuse(state: &AppState, who: &Principal, change: Change, error: AuthzError) -> AppError`.
- Test: `apps/fair-data-point-server/tests/audit_resources.rs`

**Interfaces:**

- **Consumes:** `audit::{record, record_refused, changed_fields, Change, AuditAction, RecordKind}`.
- **Produces:** no new public items.

- [ ] **Step 1: Write the failing tests.** Fixture Turtle is a minimal `dcat:Dataset` with
      `dct:title`. Resources are created with no `schema_ids`, so no SHACL is needed.
  - `creating_a_record_records_it`: `POST /api/resources` → 201, entries
    `[("resource_created","done","resource",[])]`.
  - `creating_a_draft_records_a_draft`: `POST /api/resources/draft` → `resource_draft_created`.
  - `an_edit_records_the_fields_it_changed`: create, then `PUT` with a new title →
    `resource_updated` with `["http://purl.org/dc/terms/title"]`.
  - `an_edit_that_changes_no_field_still_records_an_update`: `PUT` the same document →
    `resource_updated` with `[]`.
  - `publishing_a_draft_records_it`: `resource_published`.
  - `a_rejected_update_writes_no_entry`: create two published records with the same subject IRI,
    then `PUT` the second to the first's IRI → `409`, and no `resource_updated` entry.
  - `someone_else_editing_a_record_is_recorded_as_refused`: create as alice, `PUT` as bob → `403`,
    entry `("resource_updated","refused","resource",[])`, and the record is unchanged.
  - `an_anonymous_write_records_nothing`: `PUT` with no principal → `401`, no entries.
- [ ] **Step 2: Run** → FAIL (no entries are written yet).
- [ ] **Step 3: Implement.**
  - Call `audit::record(&mut tx, &principal, &change)` just before each `tx.commit()`.
  - `update` computes `changed_fields(&resource_fields::derive(&existing.rdf_document), &derived_new)`
    and reuses `derived_new` for `resource_fields::replace`.
  - `link_schema` and `unlink_schema` move their two statements into a transaction so the entry
    commits with them.
  - Every `authorize_edit(...)?` becomes
    `if let Err(e) = authorize_edit(..) { return Err(refuse(&state, &principal, change, e).await); }`.
    `refuse` records the refusal; if recording fails it logs `tracing::error!` with no person, and
    still returns `AppError::Forbidden(e)`, since the refusal is the answer either way.
  - Record names: the summary title for a create or edit, `existing.title` otherwise.
- [ ] **Step 4: Run the tests** → PASS. Also run `cargo test -p fair-data-point-server` (the
      existing unit tests) → PASS.
- [ ] **Step 5: Commit:** `feat(fdp): record resource changes and refusals`.

### Task 4: Record every schema change and refusal

**Files:**

- Modify: `apps/fair-data-point-server/src/metadata_schemas.rs` (`create`),
  `src/schema_drafts.rs` (`create`, `update`, `delete`), `src/schema_versions.rs` (`release`).
- Test: `apps/fair-data-point-server/tests/audit_schemas.rs`

**Interfaces:**

- **Consumes:** as Task 3, plus the `refuse` pattern, written once in `audit.rs` as
  `pub async fn refused(db: &PgPool, who: &Principal, change: Change, error: AuthzError) -> AppError`,
  which Task 3's helper also moves to.
- **Produces:** `pub fn draft_changes(before: &DraftRow, after: &DraftRequest) -> Vec<String>` in
  `schema_drafts.rs`: a subset of `["abstract_schema","extend_schema_ids","label","shacl_document"]`,
  sorted.

- [ ] **Step 1: Write the failing tests.** The fixture schema is the minimal SHACL already used in
      the existing `metadata_schemas` tests.
  - `creating_a_schema_records_it` → `schema_created`, with `record_name` = the label.
  - `editing_a_draft_records_what_changed` → `schema_draft_updated`, `["label"]`.
  - `discarding_a_draft_records_it` → `schema_draft_discarded`.
  - `releasing_a_version_records_it` → `schema_version_released`.
  - `a_non_curator_creating_a_schema_is_recorded_as_refused` → `403`, `("schema_created","refused","schema",[])`.
  - A unit test `draft_changes_names_only_what_differs` in `schema_drafts.rs`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
  - `schema_drafts::create`, `update` and `delete` wrap their write and `audit::record` in a
    transaction.
  - A `require_curator` failure goes through `audit::refused`. A refused create has no record id
    yet, so it is recorded with `Uuid::nil()` and the requested label.
- [ ] **Step 4: Run** → PASS. Move Task 3's helper to `audit::refused` and re-run Task 3's tests →
      PASS.
- [ ] **Step 5: Commit:** `feat(fdp): record schema changes and refusals`.

### Task 5: `GET /api/audit-log` for admins

**Files:**

- Create: `apps/fair-data-point-server/src/audit_log.rs`
- Modify: `src/lib.rs` (`mod audit_log;` and `.routes(routes!(audit_log::list))` in
  `protected_router`)
- Modify: `apps/fair-data-point-server/openapi.json`, `apps/fair-data-point-client/src/app/core/api-types.ts`
  (both regenerated)
- Test: `apps/fair-data-point-server/tests/audit_log_api.rs`

**Interfaces:**

- **Produces:**
  - `pub fn require_admin(who: &Principal) -> Result<(), AuthzError>`.
  - `AuditLogQuery { person: Option<String>, action: Option<AuditAction>, record_kind:
Option<RecordKind>, from: Option<NaiveDate>, to: Option<NaiveDate> }` plus `PageQuery`, as
    query params.
  - The DTO `AuditEntry { id: i64, occurred_at: DateTime<Utc>, person: Option<String>, action:
AuditAction, outcome: Outcome, record_kind: RecordKind, record_id: Uuid, record_name:
Option<String>, record_exists: bool, changed_fields: Vec<String> }`.
  - `AuditLogPage { items: Vec<AuditEntry>, total: i64, page: u32, page_size: u32 }`.
  - `operation_id = "list_audit_log"`, path `/audit-log`.
- [ ] **Step 1: Write the failing unit tests:** `require_admin` allows `admin` and refuses a curator
      and a plain user.
- [ ] **Step 2: Write the failing API tests** in `tests/audit_log_api.rs`:
  - `only_an_admin_may_read_the_log`: a curator gets `403`, an admin gets `200`.
  - `entries_come_newest_first_with_a_total`.
  - `filters_by_person_action_kind_and_dates`.
  - `the_to_date_includes_its_whole_day`.
  - `a_reversed_date_range_is_refused`: `from=2026-02-02&to=2026-02-01` → `400`.
  - `a_person_filter_matches_wildcards_literally`: `person=%` matches only a name containing `%`.
  - `a_deleted_record_is_marked`: an entry whose `record_id` is in neither table has
    `record_exists: false`.
- [ ] **Step 3: Run** → FAIL.
- [ ] **Step 4: Implement.**
  - One `QueryBuilder` for both the count and the page, as `metadata_schemas::list` does.
  - The person filter: `u.display_name ILIKE` `resource_summary::like_pattern(person)`.
  - `to` → `occurred_at < (to + 1 day)` at UTC midnight.
  - `record_exists` is an `EXISTS` over `resources` or `metadata_schemas`, chosen by kind.
  - The order is `ORDER BY e.occurred_at DESC, e.id DESC`.
- [ ] **Step 5: Run** → PASS. Then `pnpm nx run fair-data-point-client:generate-types`, and check
      that `git diff --stat` shows `openapi.json` and `api-types.ts` changed.
- [ ] **Step 6: Commit:** `feat(fdp): admin-only audit log API`.

### Task 6: Retention

**Files:**

- Modify: `src/audit.rs` (purge), `src/main.rs` (config and task), `apps/fair-data-point-server/.env.example`,
  `apps/fair-data-point-client/playwright.config.mts` (the webServer env), and every other place
  that starts this server with an explicit env (search for `SPARQL_MAX_RESULTS`).
- Test: `tests/audit_store.rs`

**Interfaces:**

- **Produces:**
  - `pub fn retention_cutoff(now: DateTime<Utc>, days: u32) -> DateTime<Utc>`.
  - `pub async fn purge(db: &PgPool, cutoff: DateTime<Utc>) -> Result<PurgeCount, sqlx::Error>`,
    where `PurgeCount { entries: u64, users: u64 }`. Both deletes run in one transaction: entries
    with `occurred_at < cutoff`, then users that no entry references.
  - `pub const PURGE_INTERVAL: Duration` (one hour).
- [ ] **Step 1: Write the failing tests.**
  - Unit test `the_cutoff_is_that_many_days_back`.
  - DB test `purging_removes_old_entries_and_unreferenced_people`: an old entry by A, a new one by
    B → purge → B's entry and user remain, A's are gone.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.**
  - `main.rs` reads `AUDIT_LOG_RETENTION_DAYS` (`u32`, must be ≥ 1, otherwise a startup error).
  - It spawns a `tokio::time::interval(PURGE_INTERVAL)` loop that logs counts only.
  - Add `AUDIT_LOG_RETENTION_DAYS=730` to `.env.example`, with a comment, and to the Playwright env.
- [ ] **Step 4: Run** → PASS. Start the server with the variable unset, and check that it fails
      with `AUDIT_LOG_RETENTION_DAYS must be set`.
- [ ] **Step 5: Commit:** `feat(fdp): purge audit entries past their retention`.

### Task 7: Keycloak sign-in events

**Files:**

- Modify: `tools/docker/keycloak/healthri-realm.json`

- [ ] **Step 1: Set the realm's event options:**
  - `"eventsEnabled": true`, `"eventsExpiration": 63072000` (730 days, matching the example
    retention), `"enabledEventTypes": ["LOGIN","LOGIN_ERROR","LOGOUT"]`;
  - `"adminEventsEnabled": true`, `"adminEventsDetailsEnabled": false` (the details would copy
    representations, with personal data, into the event).
- [ ] **Step 2: Verify:** `docker compose up -d --force-recreate keycloak`. Wait for the realm, sign
      in once as `testuser` with the password grant, then query the admin API's
      `/admin/realms/healthri/events?type=LOGIN` as the master admin. It should list one event.
- [ ] **Step 3: Commit:** `feat(keycloak): keep sign-in and admin events`.

### Task 8: The admin page in the client

**Files:**

- Create: `apps/fair-data-point-client/src/app/admin/admin-permissions.ts` (`ROLE_ADMIN`,
  `isAdmin(me)`, `AdminPermissions` service with `isAdmin` signal) and its `.spec.ts`.
- Create: `src/app/admin/admin.guard.ts` (`adminGuard`, mirroring `schemaCuratorGuard`; it sends
  everyone else to `/` with the flash message `NOT_AN_ADMIN_MESSAGE = 'Only admins can see the audit log.'`)
  and its spec.
- Create: `src/app/admin/audit-log/audit-log.model.ts` (`AuditEntry`, `AuditLogPage` from
  `api-types`).
- Create: `src/app/admin/audit-log/audit-log.service.ts` and its spec. `AuditLogService` reads the
  filters and paging from the URL through `routerQuery`. Its query params are `person`, `action`,
  `kind`, `from`, `to`, plus the paging params. It exposes `page` (`rxResource` over
  `fetchPageOrLast`), `filters` (a signal), and `setFilters(f)`/`setPaging(p)`, which navigate.
- Create: `src/app/admin/audit-log/audit-log.{ts,html,scss}` and its spec. It shows:
  - `fdp-breadcrumbs` (Home › Audit log);
  - a filter form: person (text), action (`<select>` with `<label for>`, over the 11 actions plus
    "Any"), kind, and from/to dates;
  - a table: When, Who, Action, Record (a link, or "deleted"), Changed fields (the last path
    segment of each IRI, with the full IRI as a `title`), and "refused" shown as a tag;
  - `Pagination`/`PageSize` from `@health-ri/ui`;
  - an empty state reading "No changes match these filters.".
- Modify: `src/app/app.routes.ts` (`admin/audit-log`, title `Audit log`, `canActivate: [authGuard, adminGuard]`),
  and `src/app/layout/header/header.{ts,html}` (an "Audit log" link shown only when
  `AdminPermissions.isAdmin()`), with the header spec.

- [ ] **Step 1: Write the failing specs.**
  - `isAdmin` is true only with `admin`.
  - The guard redirects a non-admin with the message.
  - The service turns the URL `?person=jo&action=resource_updated&page=2` into the request
    `GET /api/audit-log?person=jo&action=resource_updated&page=2&page_size=25`.
  - The page renders a row with a "deleted" record, and the empty state.
  - The header shows the link only for an admin.
- [ ] **Step 2: Run** `pnpm nx test fair-data-point-client` → FAIL.
- [ ] **Step 3: Implement**, following `schemas/schema-list/*`'s structure.
- [ ] **Step 4: Run tests, lint, stylelint and build** for `fair-data-point-client` → PASS.
- [ ] **Step 5: Commit:** `feat(fdp-client): admin audit log page`.

### Task 9: End-to-end

**Files:**

- Create: `apps/fair-data-point-client/e2e/audit-log.spec.ts`
- Modify: `apps/fair-data-point-client/e2e/support/api-client.ts` (export
  `ADMIN_USER = { username: 'adminuser', password: 'adminuser' }` if absent)

- [ ] **Step 1: Write the spec:**
  - `an admin sees an edit appear in the audit log`: arrange through the API as `testuser`
    (create, then edit the title). Log the browser in as `adminuser`, open `/admin/audit-log`,
    filter by action "Record updated", and expect a row naming `testuser` and the title field.
  - `a non-admin cannot reach the page or the API`: `testuser`'s storage state on
    `/admin/audit-log` lands on `/` with the message, and `GET /api/audit-log` as `testuser` is
    `403`.
- [ ] **Step 2: Run** `pnpm nx e2e fair-data-point-client -- --grep "audit log"` → PASS.
- [ ] **Step 3: Commit:** `test(fdp-client): audit log end to end`.

### Task 10: Docs, full verification, PR

- [ ] **Step 1: Run the `sync-docs` skill.** It covers the `audit.rs`/`audit_log.rs` module docs,
      `.env.example`, AGENTS.md (the role, what the FDP logs, and the `FDP_TEST_DATABASE_URL` test
      variable), and the `rust-axum-sqlx-service` skill (the DB test pattern).
- [ ] **Step 2: Run** `pnpm nx run-many -t lint test build -p fair-data-point-server fair-data-point-client`,
      the DB tests with `FDP_TEST_DATABASE_URL` set, and `pnpm nx e2e fair-data-point-client`. Quote
      each command's result.
- [ ] **Step 3: Take screenshots** of `/admin/audit-log` as `adminuser`, with the seeded data:
      empty, filtered, and at 390px wide. Save them outside the repo.
- [ ] **Step 4: Commit and open the PR.** List the screenshot paths, and say that the uncommitted
      tooling changes on `main` are not part of this branch.
