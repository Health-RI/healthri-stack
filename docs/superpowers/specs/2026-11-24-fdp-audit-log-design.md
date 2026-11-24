# FAIR Data Point audit log: design

Agreed with the requester on 2026-11-24 (see the session goal this was written from).

## Why

Admins must be able to answer "who changed this record, what did they change in it, and when?".
Until now the FDP kept no history at all, only the current `owner_name`, `created_by` and
`released_by` as text snapshots.

## Goals

- **People:** a `users` table keyed by the Keycloak `sub`, holding only the current display name
  and when the person was first and last seen. It is created or refreshed on every authenticated
  write. It holds no email and no roles; Keycloak stays the source for those.
- **One append-only audit entry per action:**
  - every change to a record or schema;
  - every write a signed-in person was refused (`403`).
- **What an entry says:**
  - who did it, and when (the server's time, in UTC);
  - the action, and whether it was done or refused;
  - the kind of record, its id, and its name at the time;
  - for an edit, the names of the fields that changed.
- **Readers:** admins only, through `GET /api/audit-log` and an "Audit log" page at
  `/admin/audit-log`. The list is paged, newest first, and filterable by person, action, record
  kind and date range.
- **Retention:** entries older than `AUDIT_LOG_RETENTION_DAYS` (required, no default in code) are
  purged on a schedule. User rows that no entry references are purged with them.
- **Sign-ins:** recorded by Keycloak's own event log, switched on in the realm file, not by the FDP.

## Non-goals

- **No old or new values in the log**, only field names. Record content (contact names, emails)
  must never become a second store of personal data.
- **No reads logged:** no views, searches, SPARQL queries or downloads.
- **No new record actions.** The server has no unpublish or delete endpoint for records today, so
  there is nothing of that kind to log. The action enum is the one place to extend when such an
  endpoint is added.

## Anti-goals

- **A change without its entry, or an entry without its change.** The entry is written in the same
  transaction as the change.
- **The log readable by anyone but an admin.** The server enforces this; the client only hides the
  page and its link.

## Decisions

- **Actions logged:**
  - records: created, draft created, updated, published, schema linked, schema unlinked;
  - schemas: created, draft created, draft updated, draft discarded, version released.
- **"Fields that changed" for a record:** the field IRIs whose set of values differs between the
  old and new document, as `resource_fields::derive` reads them. For a schema draft: which of
  `label`, `shacl_document`, `abstract_schema` and `extend_schema_ids` changed.
- **A refused write** is recorded on its own connection, since the change's transaction is
  abandoned. Only signed-in callers can be refused with a `403`; an anonymous caller gets a `401`
  and nothing is recorded.
- **The person filter** is free text matched against display names. That avoids a picker over a
  list that grows.
- **Ordering:** newest first by time, then entry id, so the order is total.
- **Database tests** run against a real Postgres when `FDP_TEST_DATABASE_URL` is set, each in a
  schema of its own, and are skipped otherwise. This follows `ncp-sync-server/tests/pg_store.rs`,
  since CI's checks job has no database.
