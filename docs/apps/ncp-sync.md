# NCP sync: design decisions

`ncp-sync-server` keeps the National Contact Point (NCP) catalogue in step with an organisation's
catalogue.

It reads every dataset of the configured catalogues from a Piveau instance (the HealthData@EU variant, hub-repo), sends creates, updates and deletes to the NCP's National
Dispatcher, and stores the identifier the NCP assigns to each one. Neither catalogue is changed.

The first source was CKAN. Its client is kept (`ckan.rs`, `tools/ckan-mock`, its contract test)
but not wired in: the service reads from Piveau only. Switching back is a change in `main.rs`
and the configuration, and needs a database of its own (see "Running it").

This document records the decisions and the plan for the MVP, so later work builds on them
instead of deciding them again. It deliberately does much less than the earlier "event-driven
integration pipeline" proposal. What it kept from that proposal, what it dropped, and why are
covered in "What we left out" below. How to run and operate it is in the runbook at the end.

## The problem in three facts

These come from the CAT-412 identifier test against the HDAB-NL acceptance Dispatcher:

1. **POST always creates a new record with a new NCP `objectId`.** It never deduplicates, even
   for byte-identical content, and never returns `ERR_HD_0105`. Sending a dataset twice creates
   a duplicate in the EU catalogue.
2. **Updates and deletes are addressed by that `objectId`**, not by our own `dct:identifier`.
3. **The `objectId` is only available asynchronously.** The POST/PUT/DELETE response is used for
   its `databaseId` only. The `objectId` appears only after two polls:
   `trackOutgoingMessage/byDbId/{databaseId}` gives the message's `domibusMessageId`s, and with
   the `@domibus.eu` suffix removed each is a `correlationId` for
   `incomingVerifications/{correlationId}`. That call eventually reports `SUCCESS` (with the
   `objectId`), `FAILED` or `DISPATCHER_ERROR`.

So someone has to remember, for each source dataset, which `objectId` it has at the NCP and what was
last sent, and has to keep an operation open until its result arrives. Neither catalogue does this,
and we won't add it to the source catalogue. That is the whole job of this service.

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

## External contracts

### Piveau hub-repo (HealthData@EU Release 8)

Checked against `hdeu-hub-repo` at the Release 8 commit `healthdata-eu-catalogue-poc` pins
(`7476386`), its OpenAPI document, and Health-RI's test instance
(`https://hdeu-test.healthdata.nl/hub/api/repo`, which has no catalogues yet). Both calls need
no API key:

- `GET /catalogues/{id}/datasets?valueType=identifiers&limit=…&offset=…` answers a JSON array of
  dataset ids, ordered by dataset URI (the query in `piveau-utils` sorts), `limit` at most 5000
  (`400` above), `404` for an unknown catalogue. There is no total count to check the pages
  against, so the client reads 5000 per page (a catalogue below that is one request), and an
  unknown catalogue or any failed page fails the whole listing.
- `GET /datasets/{id}` with `Accept: text/turtle` answers the dataset's graph, `404` for an
  unknown id. hub-repo strips its own catalogue record from it, so the content hash only
  changes with the dataset. An answer in another format is an error, not a dataset.

Dataset ids are Piveau's normalised ids (not UUIDs), unique within the instance, so the service
keys its rows on them.

### CKAN (Health-RI test environment; not wired in)

Taken from `healthri-infra-as-code`'s `main` branch, `environments/test/main.tf`:
`ckan-test.healthdata.nl`, image `ghcr.io/genomicdatainfrastructure/gdi-userportal-ckan-docker:1.5.3`
(CKAN 2.11.4). That image installs the GDI fork of ckanext-dcat at `v2.5.2`, which registers the
`euro_health_dcat_ap` profile, and enables the `dcat` plugin. Checked against the live test
instance:

- `GET /api/3/action/package_search?fq=dataset_type:dataset&fl=id&sort=id asc&rows=…&start=…`
  lists public, active datasets (private, draft and deleted ones are left out by CKAN itself).
  The filter on `dataset_type` leaves out the `dataset_series` records the
  `dataset_series` plugin adds: they aren't `dcat:Dataset`s.
- `GET /dataset/{id}.ttl?profiles=euro_health_dcat_ap` returns `text/turtle`, and `404` for an
  unknown id.

**Known content problem (2026-11-10).** On the test instance, 195 of 269 datasets render as Turtle
that doesn't parse: a list value ends up stringified inside an IRI, as in
`vcard:hasURL <['https://…']>`. One more dataset answers `500`. Both are CKAN-side (its schema
or the DCAT profile), not this service's to work around: the service records such a dataset as
`failed` with the reason and sends nothing until its output is fixed. The contract test
(`CKAN_CONTRACT_BASE_URL=https://ckan-test.healthdata.nl cargo test -p ncp-sync-server --test
ckan_contract -- --nocapture`) lists the affected ids.

### National Dispatcher

From the Dispatcher's own OpenAPI document (`openapi-national-dispatcher.yaml` in
`hdeu-dispatcher/hdeu-national-dispatcher`), with every call authenticated by an `X-API-Key`
header:

| Call                                                                | Used for                                                                                                                                           |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /national-dispatcher/datasets` (body `text/turtle`)           | create; response `{ "databaseId", "operation" }`                                                                                                   |
| `PUT /national-dispatcher/datasets/{objectId}`                      | update; response `{ "databaseId", "objectId", "operation" }`                                                                                       |
| `DELETE /national-dispatcher/datasets/{objectId}`                   | delete; the spec documents no body, so a `databaseId` is used if present and the delete is otherwise settled on the `200`                          |
| `GET /national-dispatcher/trackOutgoingMessage/byDbId/{databaseId}` | `domibusMessageId: string[]`; `404` or an empty list until the message has left                                                                    |
| `GET /national-dispatcher/incomingVerifications/{correlationId}`    | an array of reports: `status`, `objectId`, `correlationId`, `BusinessError { errorCode, errorDescription, errorDetails }`; `404` until one arrives |

The spec lists only `DELIVERED` and `FAILED` as report statuses, while CAT-412 observed `SUCCESS`
as the final one. So: `SUCCESS` is success, `FAILED` and `DISPATCHER_ERROR` are failure, and
anything else (`DELIVERED` included) means "not finished yet", which the pending timeout below
eventually catches.

## Decisions

### The source serves the HealthDCAT-AP, not us

The service fetches each dataset already serialised as RDF by the source (Piveau's hub-repo;
for CKAN, ckanext-dcat's HealthDCAT-AP profile) and sends that body to the Dispatcher unchanged.

That removes the mapping, normally the biggest and least stable part of such a pipeline, from
our code. When the source's output changes, the content hashes change and the next run pushes
the updates on its own, so no separate replay feature is needed. What ends up in the Turtle
is a matter for the source catalogue; the Dispatcher's validation tells us when it isn't enough.

### Crawl and diff on a timer; no change feed, no message bus

Each run (every `SYNC_INTERVAL_SECS`, or once with `--once`):

1. **Advance in-flight operations.** For every row with a pending operation, make the tracking
   calls. Only rows that reach a final result change.
2. **List the source.** Page through each configured Piveau catalogue. Datasets are keyed by
   their id in the source. If the listing fails, the run stops here: a partial listing must
   never be read as "everything else was deleted".
3. **Diff.** For each listed dataset with no pending operation, fetch its Turtle and hash it (an
   RDFC-1.0 canonical hash, so blank-node labels and triple order can't create false changes):
   - not at the NCP (no row, deleted, or never successfully created) → **create** (POST)
   - at the NCP and the hash differs from what it has → **update** (PUT `/datasets/{objectId}`)
   - hash equal → nothing to do

   A dataset whose Turtle can't be fetched is skipped this run, not treated as removed.

4. **Deletes.** A dataset the NCP has but the listing no longer contains → **delete**
   (DELETE `/datasets/{objectId}`). Absence from the listing is the only deletion signal the source
   gives.
5. **Restore.** A dataset that comes back after a delete is treated as a create. Its old
   `objectId` was deleted at the NCP, so it gets a new one, and the row stores it. The old one
   stays in the event log.

Hashing on every run is a deliberate choice over trusting a modification date: it also picks up
changes in how the source renders a dataset, which a date would miss. At
catalogue scale (hundreds of datasets, an hourly run) the cost is a few hundred small GETs.

A safety brake (`SYNC_MAX_DELETES_PER_RUN`) skips the whole delete step if a run would delete more
than that many datasets. A source that answers with an empty or short listing would otherwise
delete the whole national entry.

### One Postgres row per dataset tracks its state

Durability comes from Postgres, not from a message log. Each run works out what to do from the
database alone, so a restart loses nothing.

```sql
create table sync_record (
    source_id           text primary key,  -- the dataset's id in the source
    status              text not null,     -- settled state: synced | deleted | failed | needs_attention
    ncp_object_id       text,              -- set while the NCP has the dataset
    synced_hash         text,              -- canonical hash of what the NCP has
    attempted_hash      text,              -- hash of a create/update the NCP rejected
    pending_op          text,              -- create | update | delete while one is in flight
    pending_hash        text,              -- hash of the body being sent
    pending_database_id text,              -- from the Dispatcher's response
    pending_since       timestamptz,
    last_error          text,              -- error code + description, never a payload
    updated_at          timestamptz not null
);

create table sync_event (                  -- append-only: what did we send, and what became of it
    id             bigint generated always as identity primary key,
    source_id      text not null,
    op             text not null,          -- create | update | delete
    outcome        text not null,          -- succeeded | failed | needs_attention
    ncp_object_id  text,
    database_id    text,
    correlation_id text,                   -- the key to the same message in ICTU's logs
    error          text,
    at             timestamptz not null
);
```

`status` is the last settled state; a pending operation lives in the `pending_*` columns next to
it, so whatever happens to the operation, the row still says what the NCP had before it.

Lifecycle of one operation:

```
diff decides op ──► save pending_op + pending_hash + pending_since
                ──► call the Dispatcher ──► save pending_database_id
later runs      ──► trackOutgoingMessage → domibusMessageIds → incomingVerifications:
                      SUCCESS            → synced (create/update: objectId, synced_hash)
                                           deleted (delete: objectId and hash cleared)
                      FAILED / DISP_ERR  → create/update: failed, attempted_hash, last_error
                                           delete: needs_attention
                      nothing final yet  → wait; after SYNC_PENDING_TIMEOUT_SECS: needs_attention
                ──► clear pending_*, append a sync_event
```

- **One operation in flight per dataset.** The diff skips rows with a pending operation, so
  "deleted in the source before its create finished" is handled on the run after the create
  completes, once the row has an `objectId` to delete.
- **A rejected create or update isn't retried until the dataset changes.** The row keeps the
  rejected body's hash in `attempted_hash`; the next run only sends again when the hash differs.
  `ERR_HD_0105` (contents identical) is treated as success. A failed delete goes straight to
  `needs_attention`: retrying it every run would only repeat the error.
- **An unclear submission is never repeated blindly.** If the Dispatcher call fails without a
  clear rejection (a network error or a `5xx`), or the process dies after saving the intent but
  before saving the `databaseId`, the service can't tell whether the Dispatcher accepted it.
  For a create, where a repeat makes a duplicate (fact 1), the row goes to `needs_attention`. An
  update or delete is simply retried on the next run. A `4xx` is a clear rejection and counts as
  failed. A connection that couldn't even be opened (the Dispatcher is down or unreachable)
  certainly sent nothing, so any operation is just tried again next run.
- **`needs_attention` rows are left alone** until someone resolves them; see the runbook.
- **One instance at a time.** Each run takes a Postgres advisory lock and skips if another
  instance holds it, so two replicas can never both POST the same dataset.

No payloads are stored: not in the tables, not in the logs. A HealthDCAT-AP record names contact
people, and we can re-fetch the body from the source at any time. A `BusinessError`'s `errorDetails` (the
ITB validation report) quotes field values too, so only its `errorCode` and `errorDescription`
are kept. The event log is the audit trail and keeps identifiers and outcomes only.

### Failures are rows to query, not notifications

Failures appear in `sync_record` (`status in ('failed', 'needs_attention')`, with `last_error`),
in `sync_event`, and in structured `tracing` logs (source id, operation, identifiers, error code).
There is no local SHACL validation (the Dispatcher validates anyway and its result is
authoritative), no notification service and no HTTP API beyond `/health`.

### Code layout

One module per concern: `source.rs` (the two things the sync needs of a source), `piveau.rs` (the
source in use) and `ckan.rs` (kept, not wired in), `dispatcher.rs` (the Dispatcher's
calls, the two-step tracking and the `@domibus.eu` stripping), `hash.rs`, `store.rs` (the two
tables; plus an in-memory version so the sync logic is tested without Postgres in CI), and
`sync.rs` (the decisions and state transitions above, knowing nothing about HTTP or SQL).
`main.rs` reads the configuration and runs the loop.

The server has no client and no JSON API, so it skips the `utoipa`/OpenAPI split and Keycloak the
other servers have. Both come with the first protected endpoint, if one is ever needed.

### Configuration

All from env, none of it defaulted in code (see CLAUDE.md): `DATABASE_URL`, `PORT` (for
`/health`; local dev `8086`), `PIVEAU_BASE_URL`, `PIVEAU_CATALOGUE_IDS` (comma-separated),
`DISPATCHER_BASE_URL`, `DISPATCHER_API_KEY`,
`HTTP_TIMEOUT_SECS`, `SYNC_INTERVAL_SECS`, `SYNC_PENDING_TIMEOUT_SECS`,
`SYNC_MAX_DELETES_PER_RUN`. The API key is a secret: env only, never logged, never in
`.env.example`. There is one key; changing it is a restart, during which pending operations just
wait for the next run.

## What we left out of the earlier proposal, and why

The earlier proposal's analysis of the problem was right and is used here: the asynchronous
`objectId`, crawl-and-diff with deletion by absence, content hashing, treating delete as just as
important as create, and payload-free telemetry. What it built on top of that is not needed for
an MVP:

| Proposal                            | Here                                     | Why                                                                                                  |
| ----------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Kafka/Redpanda, 9 topics            | A pending operation on the row           | The only state that has to survive a restart is a dataset's pending operation, and one row holds it. |
| Camel stage per step                | One loop in one binary                   | At this volume nothing runs at different rates.                                                      |
| Separate transform stage + replay   | the source renders; hashes detect change | No mapping code of our own means nothing to replay.                                                  |
| Self-hosted ITB SHACL validator     | Dispatcher validates                     | Its result is authoritative. Local validation only gives faster feedback, not needed at first.       |
| Novu + notification service         | Status rows + logs                       | Who to notify (the proposal's §5.4) is still undecided, so nothing to build yet.                     |
| Kafka Connect audit sinks           | `sync_event` table                       | Written in the same transaction as the state change, so it can't drift out of sync.                  |
| Reusable blueprint for every source | A small `Source` interface               | Built for the sources we actually have: Piveau, and CKAN before it.                                  |

Two claims in that proposal's §3.8 don't match CAT-412 and shouldn't be relied on. The `objectId`
a PUT may return is not used: CAT-412 found it only in the final report. And `ERR_HD_0105`
("contents are identical") never triggered on a repeated POST, so the Dispatcher's duplicate check
is not a second line of defence. Our content hash is the only one.

## Plan

One PR each, stacked, in this order:

All done, plus later additions: one log line per outcome (7), mocks for a runnable local set-up
(8), and Piveau as the source (9).

1. This document.
2. **Scaffold `apps/ncp-sync-server`** per the `rust-axum-sqlx-service` skill: database + user in
   `postgres-init`, migrations for the two tables, configuration, `/health`, the run loop and
   `--once` (with nothing to do yet).
3. **Dispatcher client** (`dispatcher.rs`): submit + two-step poll, typed outcomes, tested against
   an in-test fake that copies the asynchronous flow, `DELIVERED` and `404`s included.
4. **CKAN client and content hash** (`ckan.rs`, `hash.rs`), tested against a fake, plus a contract
   test against the real test CKAN that runs only when `CKAN_CONTRACT_BASE_URL` is set.
5. **Sync**: the store, the state machine, the delete brake and the advisory lock, wired into the
   loop. Tested end to end with both fakes: create → objectId stored; edit → PUT; no change →
   nothing sent; removal → DELETE; restore → new objectId; rejection → no retry until the content
   changes; unclear create → `needs_attention`.
6. **Runbook**: first run against acceptance, datasets already at the NCP, and resolving
   `needs_attention` rows.

Still to do: the first run against the acceptance Dispatcher, from the whitelisted network (see
the runbook), which also gives `SYNC_PENDING_TIMEOUT_SECS` and `SYNC_INTERVAL_SECS` real values.

## Decided questions

- **Which source:** a Piveau instance (HealthData@EU Release 8), the catalogues listed in
  `PIVEAU_CATALOGUE_IDS`. Before that, Health-RI's test CKAN (versions as above), still in the
  code but not wired in.
- **Scope:** every dataset of the configured catalogues. Listing them explicitly, rather than
  every catalogue of the instance, keeps a catalogue added to Piveau from going to the NCP
  unannounced.
- **Datasets already at the NCP:** either deleted first or entered by hand; see the runbook.
- **Future NCP API changes:** not planned for. If they come, `dispatcher.rs` is where they land.
- **API key:** one key, no overlap during a change.

## Runbook

### Running it

The service needs its own Postgres database (`ncp_sync`, created by
`tools/docker/postgres-init`; an existing local volume needs `docker compose down -v` once to
pick it up), a Piveau instance and a National Dispatcher. It needs no inbound traffic but `/health`.

**Locally, against the mocks** (the default `.env.example`): `tools/piveau-mock` (port 8089) serves
the synthetic datasets in `tools/piveau-mock/fixtures/` (one directory per catalogue), one of them
deliberately invalid;
`tools/ncp-dispatcher-mock` (port 8088) follows the Dispatcher's asynchronous flow and keeps
what "the NCP" holds in memory. The service's tests run against the same two mocks.

```bash
docker compose up -d postgres
for p in apps/ncp-sync-server tools/piveau-mock tools/ncp-dispatcher-mock; do cp $p/.env.example $p/.env; done
pnpm nx run-many -t serve -p piveau-mock ncp-dispatcher-mock ncp-sync-server
```

Within a minute the two valid fixtures are created at the mock NCP. Then try the lifecycle:

```bash
# What the mock NCP holds, by objectId.
curl -s localhost:8088/__mock/datasets
# Edit a dataset in "Piveau" (any Turtle body), or delete it; the next runs update or delete it.
curl -X PUT --data-binary @my-dataset.ttl localhost:8089/__mock/catalogues/example-catalogue/datasets/example-cohort-a
curl -X DELETE localhost:8089/__mock/catalogues/example-catalogue/datasets/example-registry-b
# Make the NCP refuse later submissions with an error code, never finish them, or succeed again.
curl -X PUT -H 'content-type: application/json' -d '{"fail":"ERR_HD_0101"}' localhost:8088/__mock/outcome
curl -X PUT -H 'content-type: application/json' -d '"never"' localhost:8088/__mock/outcome
curl -X PUT -H 'content-type: application/json' -d '"succeed"' localhost:8088/__mock/outcome
```

`cargo run -p ncp-sync-server -- --once` does a single run and exits instead.

**Against real services**, change the variables in `apps/ncp-sync-server/.env` (or the
environment); either side can be real while the other is a mock:

- Piveau: `PIVEAU_BASE_URL=https://hdeu-test.healthdata.nl/hub/api/repo` (Health-RI's test
  instance, readable without credentials) and `PIVEAU_CATALOGUE_IDS` set to its catalogue ids.
  The opt-in contract test checks an instance first:
  `PIVEAU_CONTRACT_BASE_URL=… PIVEAU_CONTRACT_CATALOGUE_IDS=… cargo test -p ncp-sync-server --test piveau_contract -- --nocapture`.

One database per source: the rows are keyed by the source's dataset ids, so pointed at another
source the service would read every dataset it synced as deleted (the delete cap would hold
that back, but the database belongs to one source).

- The real National Dispatcher, locally: Health-RI's `healthdata-eu-catalogue-poc` runs it, with
  eDelivery and the EU catalogue behind it, in its `exchange` profile (Docker with 12 to 16 GB of
  memory, a first build of 15 to 30 minutes; see that repository's README). Then
  `DISPATCHER_BASE_URL=http://localhost:6100` and `DISPATCHER_API_KEY` set to the PoC's national
  dispatcher key from its README.
- The HDAB-NL acceptance Dispatcher, `https://ap.hdab-nl.eu`, only answers from Health-RI's
  whitelisted network, with the key ICTU issued. Put that key in your own `.env` or the
  environment, never in a committed file.

Each run ends with one log line, `sync run finished`, counting what it listed, sent, settled,
skipped and held back. A failed run (store or source listing down) logs `sync run failed` and is
tried again on the next tick. Only one instance runs at a time; a second one logs `another
instance is syncing` and waits for its next tick.

### The container image

`apps/ncp-sync-server/Dockerfile` builds the service from the repository root (the Cargo
workspace):

```bash
docker build -f apps/ncp-sync-server/Dockerfile -t ncp-sync-server .   # or: pnpm nx docker-build ncp-sync-server
```

- **Build stage:** `rust:1.98.0-slim-trixie`, the same compiler as `rust-toolchain.toml`.
- **Runtime image:** `gcr.io/distroless/cc-debian13:nonroot`, which has glibc, libgcc and CA
  certificates but no shell. It runs as user 65532.
- **Pinning:** both images are pinned by tag and digest. Bump the build image together with
  `rust-toolchain.toml`.
- **Build context:** `Dockerfile.dockerignore` allow-lists the Rust packages, and keeps out
  `.env` files and build output.

Nothing environment-specific is baked in; configuration is the same variables as `.env.example`:

```bash
docker run --rm -p 8086:8086 --env-file apps/ncp-sync-server/.env ncp-sync-server            # service
docker run --rm --env-file apps/ncp-sync-server/.env ncp-sync-server --once                  # one run, e.g. a scheduled job
```

From inside a container, `localhost` is the container itself: point `DATABASE_URL`,
`PIVEAU_BASE_URL` and `DISPATCHER_BASE_URL` at addresses the container can reach (or use
`--network host` on Linux). Run one replica: the advisory lock makes a second one skip its
runs, so more replicas add nothing.

**Publishing.** Every push to `main` runs `.github/workflows/images.yml`, which publishes this
image when what it is built from changed: its own crate, the workspace crates it uses, or the
dependencies it resolves to in `Cargo.lock` (see "Only changed apps are redeployed" in
`docs/deployment/test-environment.md`); a docs-only push, or a new dependency of another crate, publishes nothing.
To publish, Nx runs three targets in a chain: `docker-build` builds the image, `docker-tag` tags it
as `ghcr.io/health-ri/ncp-sync-server:<commit sha>`, and `docker-push` pushes that tag. Environments
pin an image by that commit SHA, like the other Health-RI images. The target needs `IMAGE_REGISTRY`
and `IMAGE_TAG`, and fails without them:

```bash
IMAGE_REGISTRY=ghcr.io/health-ri IMAGE_TAG=$(git rev-parse HEAD) pnpm nx docker-push ncp-sync-server   # by hand, after docker login
```

### The first run against an NCP

1. **Datasets the NCP already has** (published some other way) would be created a second time.
   Either delete them at the NCP first, or tell the service about them before the first run:

   ```sql
   -- One row per dataset: its id in the source and the objectId the NCP gave it. A synced_hash that
   -- can't match makes the first run send the current version as an update, not a create.
   INSERT INTO sync_record (source_id, status, ncp_object_id, synced_hash, updated_at)
   VALUES ('<source id>', 'synced', '<objectId>', 'seeded', now());
   ```

2. Start with a small `SYNC_MAX_DELETES_PER_RUN` (the example's 10). The first run creates
   everything valid. Each submission then takes several runs to settle, depending on the
   Dispatcher; follow them with the queries below.
3. Measure how long a submission takes to reach its final report, and set
   `SYNC_PENDING_TIMEOUT_SECS` well above that (the example's 48 hours is a placeholder) and
   `SYNC_INTERVAL_SECS` to taste.

### Reading the logs

Every log line carries its facts as fields (`source_id`, `op`, `outcome`, `ncp_object_id`,
`database_id`, `correlation_id`, `error`), never a dataset's content. The lines that matter:

| Level   | Message                                            | When                                                                            |
| ------- | -------------------------------------------------- | ------------------------------------------------------------------------------- |
| `info`  | `sync run started` / `sync run finished`           | Each run; the second has the run's totals and `duration_ms`.                    |
| `info`  | `submitted to the Dispatcher`                      | A create, update or delete was accepted for processing, with its `database_id`. |
| `info`  | `NCP sync succeeded`                               | The NCP applied it, with its `ncp_object_id` and `correlation_id`.              |
| `warn`  | `NCP sync refused; …`                              | The Dispatcher or the NCP refused it; `error` has the code.                     |
| `error` | `NCP sync needs attention; …`                      | The service can't tell what the NCP has (see below); `error` says why.          |
| `warn`  | `not sent: the source's Turtle … is invalid`       | Once per dataset, until the source's output for it changes.                     |
| `warn`  | `… trying again next run`                          | A transient problem (source or Dispatcher unreachable, an unclear update).      |
| `error` | `more datasets disappeared from the source than …` | The delete cap held back every delete this run.                                 |
| `error` | `sync run failed; …`                               | The run stopped (database or source listing down).                              |

Each `NCP sync …` line is written together with a `sync_event` row, so the two always agree.
`RUST_LOG=ncp_sync_server=debug` adds a line per unchanged dataset and per submission still
waiting for its report. To follow one dataset, filter on its `source_id`; to follow it into
ICTU's logs, use the `correlation_id`.

### What to look at

```sql
-- Everything that needs a person, with the reason.
SELECT source_id, status, ncp_object_id, last_error, updated_at
FROM sync_record WHERE status IN ('failed', 'needs_attention') ORDER BY updated_at;

-- What is in flight, and since when.
SELECT source_id, pending_op, pending_database_id, pending_since
FROM sync_record WHERE pending_op IS NOT NULL ORDER BY pending_since;

-- One dataset's history. correlation_id finds the same message in ICTU's logs.
SELECT op, outcome, ncp_object_id, database_id, correlation_id, error, at
FROM sync_event WHERE source_id = '<source id>' ORDER BY id;
```

`failed` rows fix themselves: they are sent again as soon as the dataset changes in the source (for
invalid Turtle, as soon as the source serves it validly). The fix belongs in the dataset or the source.

### Resolving `needs_attention`

The service leaves these rows alone, because it can't tell what the NCP has. Find out first:
`GET /national-dispatcher/trackOutgoingMessage/byDbId/{database_id}` (the row's
`pending_database_id`, or the last event's `database_id`) and the NCP catalogue itself. Then
set the row to what is true, and the next run carries on from there:

```sql
-- The NCP has the dataset as <objectId>: the next run sends the current version as an update.
UPDATE sync_record SET status = 'synced', ncp_object_id = '<objectId>', synced_hash = 'resolved',
    attempted_hash = NULL, pending_op = NULL, pending_hash = NULL, pending_database_id = NULL,
    pending_since = NULL, last_error = NULL, updated_at = now()
WHERE source_id = '<source id>';

-- The NCP doesn't have it: the next run creates it (or does nothing, if the source no longer lists it).
UPDATE sync_record SET status = 'deleted', ncp_object_id = NULL, synced_hash = NULL,
    attempted_hash = NULL, pending_op = NULL, pending_hash = NULL, pending_database_id = NULL,
    pending_since = NULL, last_error = NULL, updated_at = now()
WHERE source_id = '<source id>';
```

A duplicate the NCP got from an unclear create is deleted at the NCP by hand
(`DELETE /national-dispatcher/datasets/{objectId}`), keeping the one the row points at.

### Retention

`sync_record` holds one row per dataset ever seen, `sync_event` a few rows per change. Neither
holds a payload, a name or an address: only source dataset ids, NCP identifiers, hashes and error codes.
Nothing is pruned for now; if the event log ever needs it, deleting rows older than the audit
period is safe, since no decision reads `sync_event`.
