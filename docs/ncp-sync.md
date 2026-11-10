# NCP sync: design decisions

`ncp-sync-server` keeps the National Contact Point (NCP) catalogue in step with an organisation's
CKAN catalogue. It reads every public dataset from CKAN, sends creates, updates and deletes to
the NCP's National Dispatcher, and stores the identifier the NCP assigns to each one. Neither
catalogue is changed.

This document records the decisions and the plan for the MVP, so later work builds on them
instead of deciding them again. It deliberately does much less than the earlier "event-driven
integration pipeline" proposal. What it kept from that proposal, what it dropped, and why are
covered in "What we left out" below.

## The problem in three facts

These come from the CAT-412 identifier test against the HDAB-NL acceptance Dispatcher:

1. **POST always creates a new record with a new NCP `objectId`.** It never deduplicates, even
   for byte-identical content, and never returns `ERR_HD_0105`. Sending a dataset twice creates
   a duplicate in the EU catalogue.
2. **Updates and deletes are addressed by that `objectId`**, not by our own `dct:identifier`.
3. **The `objectId` is only available asynchronously.** The POST/PUT/DELETE response contains
   only a `databaseId`. The `objectId` appears only after two polls:
   `trackOutgoingMessage/byDbId/{databaseId}` gives a `domibusMessageId`, and with its
   `@domibus.eu` suffix removed that becomes the `correlationId` for
   `incomingVerifications/{correlationId}`. That call eventually reports `SUCCESS` (with the
   `objectId`), `FAILED` or `DISPATCHER_ERROR`.

So someone has to remember, for each CKAN dataset, which `objectId` it has at the NCP and what was
last sent, and has to keep an operation open until its result arrives. Neither catalogue does this,
and we won't add it to CKAN. That is the whole job of this service.

## No off-the-shelf tool fits

These were checked and rejected:

- **ckanext-harvest / ckanext-dcat harvesters** pull metadata _into_ CKAN. We need to push out
  of it.
- **piveau importers (consus)** feed a piveau hub. The Dispatcher is a different, eDelivery-backed
  push API with its own two-step tracking.
- **Integration platforms** (Apache Camel, n8n, Airbyte, Kafka Connect) would still need custom
  code for the two-step tracking and still need our own mapping table. You run and configure a
  platform and still write the hard part yourself.

The service is therefore written from scratch, but small: one Rust binary, one Postgres database
and two tables, on this repo's existing stack (axum, sqlx, Postgres). No frontend.

## Decisions

### CKAN generates the HealthDCAT-AP, not us

ckanext-dcat has shipped a HealthDCAT-AP profile since v2.2.0 (2025-01). The service fetches each
dataset already serialised: `GET /dataset/{id}.ttl?profiles=euro_health_dcat_ap` (Turtle, which
CAT-412 shows the Dispatcher accepts). It sends that body to the Dispatcher unchanged.

That removes the mapping, normally the biggest and least stable part of such a pipeline, from
our code. When ckanext-dcat's mapping improves, the content hashes change and the next run pushes
the updates on its own, so no separate replay feature is needed. If the organisation's CKAN does
not run ckanext-dcat ≥ 2.2, see open question 1 before writing a mapping of our own.

### Crawl and diff on a timer; no change feed, no message bus

Each run (every `SYNC_INTERVAL`, plus a `--once` mode for manual and CI runs):

1. **Advance in-flight operations.** For every row with a pending operation, make the next
   tracking call (see below). Only rows that reach a final result change.
2. **List CKAN.** Page through `package_search` for public, active datasets. Optional filter:
   `CKAN_FILTER_QUERY`, a Solr `fq`, for example to limit to one organisation. Datasets are keyed
   by CKAN's package `id` (a UUID that stays the same when the slug `name` changes).
3. **Diff.** For each listed dataset with no pending operation, fetch its Turtle and hash it
   (canonical RDF hash, `shacl-validation::canonical_hash`, so blank-node labels and triple order
   can't create false changes):
   - no row, or row `deleted` → **create** (POST)
   - row `synced` and hash differs → **update** (PUT `/datasets/{objectId}`)
   - hash equal → nothing to do
4. **Deletes.** A row that is `synced` but whose dataset is missing from the listing → **delete**
   (DELETE `/datasets/{objectId}`). CKAN removes deleted and private datasets from
   `package_search`, so a missing dataset is the deletion signal. The same is true for FDPs; see
   the earlier proposal's §4.4.
5. **Restore.** A dataset that comes back after a delete is treated as a create. Its old
   `objectId` was deleted at the NCP, so it gets a new one, and the row stores it. The old one
   stays in the event log.

Hashing on every run is a deliberate choice over trusting CKAN's `metadata_modified`. It also picks
up changes in how ckanext-dcat renders a dataset, which `metadata_modified` would miss. At
catalogue scale (hundreds of datasets, a daily or hourly run) the cost is negligible. Skipping
the fetch when `metadata_modified` hasn't changed is an easy optimisation if that ever matters.

A "safety brake" (`SYNC_MAX_DELETES_PER_RUN`) stops the delete step if a run would delete more
than that many datasets. A CKAN outage or a wrong filter returns an empty or short listing, and
without the brake that would delete the whole national entry.

### One Postgres row per dataset tracks its state

Durability comes from a state column in Postgres, not from a message log. Each run works out
what to do from the database alone, so a restart loses nothing.

```sql
create table sync_record (
    ckan_id            uuid primary key,     -- CKAN package id
    ncp_object_id      uuid,                 -- NCP-assigned; null until first create succeeds
    synced_hash        text,                 -- canonical hash of the last body the NCP accepted
    status             text not null,        -- 'synced' | 'pending' | 'failed' | 'deleted'
                                             -- | 'needs_attention'
    pending_op         text,                 -- 'create' | 'update' | 'delete' while in flight
    pending_hash       text,                 -- hash of the body being sent
    pending_database_id text,                -- from the POST/PUT/DELETE response
    pending_correlation_id text,             -- after the first tracking poll
    pending_since      timestamptz,
    last_error         text,                 -- Dispatcher error code + message, no payload
    updated_at         timestamptz not null
);

create table sync_event (                    -- append-only history: "what did we send, when"
    id             bigint generated always as identity primary key,
    ckan_id        uuid not null,
    op             text not null,            -- create | update | delete
    outcome        text not null,            -- success | failed | dispatcher_error | timeout
    ncp_object_id  uuid,
    database_id    text,
    correlation_id text,                     -- the key to look up the same event in ICTU's logs
    error          text,
    at             timestamptz not null
);
```

Lifecycle of one operation:

```
(diff decides op) ──► write pending_op + pending_hash, status=pending
                  ──► call Dispatcher ──► store pending_database_id
next runs         ──► trackOutgoingMessage → store pending_correlation_id
                  ──► incomingVerifications → final result:
                        SUCCESS           → status=synced, ncp_object_id, synced_hash=pending_hash
                                            (delete: status=deleted, ncp_object_id=null)
                        FAILED/DISP_ERROR → status=failed, last_error; retried on the next
                                            run only if the content hash changes
                  ──► clear pending_*, append sync_event
```

- **One operation in flight per dataset.** The diff skips rows with a pending operation, so
  "deleted in CKAN before its create finished" is handled on the run after the create
  completes, once the row has an `objectId` to delete. Operations on different datasets are
  independent.
- **Stuck operations time out.** An operation pending for longer than `SYNC_PENDING_TIMEOUT`
  goes to `needs_attention` and is not retried automatically.
- **The one gap we accept.** If the process dies after the Dispatcher accepted a POST but before
  we stored its `databaseId`, we can't tell whether the POST happened. Because a repeated POST
  creates a duplicate (fact 1), that row goes to `needs_attention` instead of being retried
  blindly. The pending operation is written _before_ the call to make this case detectable.
  Fully closing the gap would require the Dispatcher to support an idempotency key or a lookup
  by `dct:identifier` (open question 4).
- **One instance at a time.** Each run takes `pg_try_advisory_lock` and skips if another
  instance holds it. That one line rules out two replicas each POSTing the same dataset.

No payloads are stored: not in the tables, not in the logs. A HealthDCAT-AP record names contact
people, and we can re-fetch the body from CKAN at any time. The event log is the audit trail
and keeps identifiers and outcomes only. Like `data-request-server`, the service has no other
state.

### Failures are rows to query, not notifications

In the MVP, failures appear in `sync_record` (`status in ('failed', 'needs_attention')`, with
`last_error`) and in structured `tracing` logs (CKAN id, operation, correlation id, error code,
no body). An `ERR_HD_0101` (validation) error is recorded with its error code. The Dispatcher's
ITB report quotes field values, so it is not logged in full.

There is no local SHACL validation: the Dispatcher validates anyway and its result is
authoritative. There is also no notification service. A read-only `GET /api/sync-records`
endpoint behind Keycloak is the first addition if querying the database turns out to be
too awkward.

### The Dispatcher client is the only code that knows the NCP API

The NCP API is expected to change within about six months. All Dispatcher calls, the two-step
tracking, the `@domibus.eu` stripping and the error-code mapping go in one module
(`dispatcher.rs`) behind a small interface (`submit`, `poll`). If the API gains a synchronous
`objectId`, an idempotency key or a lookup endpoint, only that module and the state machine's
use of it change. The same goes for `ckan.rs` on the source side. It becomes a `crates/` library
only if a second service ever needs it, as happened with `crates/dataverse`.

### Configuration

All from env, none of it defaulted in code (see CLAUDE.md): `DATABASE_URL`, `PORT` (for
`/health`; local dev `8086`), `CKAN_BASE_URL`, `CKAN_FILTER_QUERY` (optional, explicit empty
value means none), `DISPATCHER_BASE_URL`, `DISPATCHER_API_KEY`, `SYNC_INTERVAL`,
`SYNC_PENDING_TIMEOUT`, `SYNC_MAX_DELETES_PER_RUN`. The API key is a secret: env only, never
logged, never in `.env.example`.

## What we left out of the earlier proposal, and why

The earlier proposal's analysis of the problem was right and is used here: the asynchronous
`objectId`, crawl-and-diff with deletion by absence, content hashing, treating delete as just as
important as create, and payload-free telemetry. What it built on top of that is not needed for
an MVP:

| Proposal                                        | Here                                     | Why                                                                                                       |
| ----------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Kafka/Redpanda, 9 topics                        | A status column                          | The only state that has to survive a restart is a dataset's pending operation, and one row holds it.      |
| Camel stage per step                            | One loop in one binary                   | At this volume nothing runs at different rates.                                                            |
| Separate transform stage + replay               | ckanext-dcat renders; hashes detect change | No mapping code of our own means nothing to replay.                                                       |
| Self-hosted ITB SHACL validator                 | Dispatcher validates                     | Its result is authoritative. Local validation only gives faster feedback, not needed at first.             |
| Novu + notification service                     | Status rows + logs                       | Who to notify (the proposal's §5.4) is still undecided, so nothing to build yet.                           |
| Kafka Connect audit sinks                       | `sync_event` table                       | One table, written in the same transaction as the state change, so it can't drift out of sync.            |
| Reusable blueprint for every source             | One CKAN source module                   | Built for the source we actually have. Extract the general version when a second source exists.           |

Two claims in that proposal's §3.8 don't match CAT-412 and shouldn't be relied on. PUT does not
return the `objectId` synchronously. And `ERR_HD_0105` ("contents are identical") never triggered
on a repeated POST, so the Dispatcher's duplicate check is not a second line of defence. Our
content hash is the only one.

## Plan

One PR each, in this order:

1. **Scaffold `apps/ncp-sync-server`** per the `rust-axum-sqlx-service` skill (database + user in
   `postgres-init`, `/health`, migrations for the two tables, `--once` flag). No Keycloak client
   yet, since there's no protected route.
2. **Dispatcher client** (`dispatcher.rs`): submit + two-step poll, error codes as typed
   variants, tested against an in-test fake router that copies the asynchronous flow, including
   `DELIVERED` as an intermediate status. A contract test against acceptance runs only when
   `DISPATCHER_BASE_URL` is set, like `crates/dataverse`'s, and deletes what it creates.
3. **CKAN client** (`ckan.rs`): paged `package_search` + `/dataset/{id}.ttl` with the
   HealthDCAT-AP profile, tested against a fake.
4. **Sync loop**: diff, state machine, delete brake, advisory lock, event log. Integration tests
   with both fakes cover create → SUCCESS → objectId stored; edit → PUT; no change → nothing sent;
   removal → DELETE; restore → new objectId; FAILED → no retry until the content changes; crash
   between intent and `databaseId` → `needs_attention`.
5. **Run it against acceptance** with a test CKAN (or the org CKAN's staging) for one full
   create/update/delete/restore cycle, to choose real values for `SYNC_INTERVAL` and
   `SYNC_PENDING_TIMEOUT`.

Later, only when needed: a read-only status endpoint, local SHACL pre-checks, notifications, and
a `metadata_modified` short-circuit.

## Open questions

1. **Does the organisation's CKAN run ckanext-dcat ≥ 2.2 with the `euro_health_dcat_ap`
   profile?** If not, upgrading it is much cheaper than writing and maintaining a mapping
   ourselves. If it can't be upgraded, the mapping becomes the next decision.
2. **Which CKAN datasets are in scope:** everything public, or one organisation or a tag
   (`CKAN_FILTER_QUERY`)?
3. **Datasets already at the NCP:** some (such as RIVM's) were published by other means. The
   first run would POST them again and create duplicates. Either delete them first, or seed
   `sync_record` with their `objectId`s by hand (a SQL insert, documented, no tooling).
4. **NCP roadmap:** ask ICTU whether the expected API changes add an idempotency key, a
   synchronous `objectId`, or a lookup by `dct:identifier`. Any one of them closes the crash gap
   above and simplifies the state machine.
5. **API key rotation:** can two keys be valid at once? If not, a rotation is a short outage. That
   is acceptable here, because pending operations just wait for the next run.
