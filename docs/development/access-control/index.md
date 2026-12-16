# Access control and sharing

!!! abstract "Status"
    **Concept, not built.** How the transactional services in this monorepo decide who may do what
    with which record, and how people share a record to work on it together, with the guarantee that
    a decision and the change it allows happen in one database transaction. The steps to build it are
    in [Remaining Work](remaining-work.md).

"Transactional services" here means the ones where people create and change data: today
`fair-data-point-server` (records and schemas, see [FAIR Data Point](../fair-data-point/index.md))
and `data-request-server` (requests in Dataverse, see [Data Request Service](../data-request/index.md)).
Read-only services (`portal-server`) and admin-only ones (`federated-catalog-server`'s sources) only
need what already exists: a valid token and, for admin actions, a global role.

## Where we are

- **Identity.** `crates/keycloak-auth` validates a Keycloak token and produces an
  `auth_core::Principal`: a stable `subject` and a set of realm roles. Nothing else is in it, and it
  stays that way.
- **Global roles.** Two realm roles exist: `admin` and `schema-curator`. Each service declares the
  role names it uses as constants next to what they protect.
- **Records.** A record has exactly one owner (`resources.owner_subject`). Whether someone may edit
  is one free function: the owner or `admin` (`resources::authorize_edit`). A draft is visible only
  to whoever may edit it. Anyone else gets "not found".
- **Transactions.** Updates already lock the record (`SELECT … FOR UPDATE`) before checking and
  writing, inside one transaction.
- **What is missing.** Nobody can share a record. A second person working on it means making them
  `admin`. The client decides what to show from role names (`schema-permissions.ts`), so the same
  rule exists twice, in Rust and in TypeScript.
!!! warning "A gap to close first"
    Every server reads `KEYCLOAK_AUDIENCE` as optional and skips the audience check when it is
    missing, so a token issued for one app would be accepted by another.

AGENTS.md already names the next step: when roles and resources grow, add "a `Permission` layer
between role names and authorization checks — not a bigger `Principal`". This document is that layer.

### Found in the code

A closer read of `fair-data-point-server` and its client turned up these points. Each one shapes a
step in [Remaining Work](remaining-work.md).

- **Linking a schema is not one transaction.** `resources::link_schema` and `unlink_schema` read the
  record without a lock, check `authorize_edit`, and then write on the pool. `link_schema`'s
  `DELETE` of the old link and `INSERT` of the new one are two separate statements. A revoke between
  the check and the write is not seen, and a failure between the two statements leaves the record
  with no link. `update` and `publish` already do it right (`FOR UPDATE` inside one transaction).
- **A list's total and its page are separate snapshots.** `list_resources` runs `COUNT(*)` and the
  page query as two statements on the pool, so a write in between makes them disagree. Running both
  (and `fetch_links`) in one `REPEATABLE READ READ ONLY` transaction fixes this without locking.
- **Lists show published records only.** Every list query starts from `r.state = 'published'`, so
  a draft can be reached by its id and never through a list, not even by its owner (`mine=true`
  only narrows the published ones). "Shared with me" needs the visibility condition in place of that
  fixed filter, in the list and in the facet queries that share `push_conditions`.
- **The client repeats the server's rule.** `resource-detail.ts` computes
  `canEdit = owned_by_me || roles.includes('admin')`, a copy of `authorize_edit`. It goes away once
  the record DTO carries `permissions`.
- **The identity has no verified email.** `Principal` has `email` but not whether it is verified,
  and `keycloak-auth` does not read Keycloak's `email_verified` claim. Accepting an invitation needs
  it.
- **Editing a published record goes live at once.** `update` on a published record re-indexes it
  immediately. Changing a published record is therefore publishing, which matters as soon as
  editor and publisher are separate roles.
- **The FAIR Data Point has no list of users.** It only knows the subjects that have created
  something, so there is nobody to pick when sharing. Sharing therefore always starts with an
  invitation, also for someone who already has an account.

## The idea in one paragraph

Keycloak says **who** you are and which **global roles** you hold. Each service keeps, in its own
database, **who holds which role on which record**: owner, editor, reviewer, publisher. A small shared
crate turns these two inputs plus an action into one decision. Each service calls it inside the
transaction that performs the change: lock the record, read the grants, decide, write, log, commit.
Lists use the same rules as a SQL condition, so paging and totals stay correct. The client never
decides: every record in an API response carries the actions the caller may perform on it.

## The picture

```mermaid
flowchart TB
    KC["Keycloak, realm healthri<br/>identity and global roles only"]
    CL["Angular client<br/>shows what permissions allow"]

    subgraph CRATES["Shared crates"]
        AC["auth-core<br/>Principal: subject + global roles"]
        KA["keycloak-auth<br/>token check: signature, iss, aud, exp"]
        ACX["access (new)<br/>actions, record roles, decide,<br/>sharing rules, no I/O"]
    end

    subgraph FDP["fair-data-point-server"]
        POL["Record policy<br/>which role permits which action"]
        H["Handlers<br/>one transaction per request"]
        DB[("Postgres<br/>resources, resource_grants,<br/>invitations, access_events, outbox")]
    end

    subgraph DRS["data-request-server"]
        POL2["Request policy"]
        DV[("Dataverse<br/>system of record")]
    end

    KC -- "access token" --> CL
    CL -- "bearer token, aud = this service" --> KA
    KA --> AC
    AC --> H
    ACX --> POL
    ACX --> POL2
    POL --> H
    H <--> DB
    POL2 <--> DV
    H -- "record + permissions" --> CL
```

## Two layers, kept apart

| Layer | Answers | Lives in | Examples | Changed by |
| --- | --- | --- | --- | --- |
| **Global role** | What kind of user are you, everywhere? | Keycloak realm roles | `admin`, `schema-curator` | An administrator, rarely |
| **Record role** (a grant) | What may you do with this one record? | The service's own database | owner, editor, reviewer, publisher of record R | Owners, daily |

Record roles never go into Keycloak:

- the realm would grow by one entry per record;
- the identity provider would learn which person works on which health dataset;
- a revoked right would live on in every token already issued until it expires.

Global roles stay out of service databases for the opposite reason: they describe a person, not a
record, and one place manages them for every service.

## Actions and record roles

Each service declares its own actions and roles as Rust enums next to the resource, the same way role
names are declared today. For records in the FAIR Data Point:

| | view draft | edit | review | publish | share |
| --- | :-: | :-: | :-: | :-: | :-: |
| owner | ✓ | ✓ | ✓ | ✓ | ✓ |
| editor | ✓ | ✓ | | | |
| reviewer | ✓ | | ✓ | | |
| publisher | ✓ | | | ✓ | |
| `admin` (global) | ✓ | ✓ | ✓ | ✓ | ✓ |
| anyone, signed in or not | published records only | | | | |

The rules:

- **Deny by default.** A grant permits exactly what its role permits, so a reviewer cannot publish.
- **The creator becomes owner** in the same transaction that creates the record. A record always has
  at least one owner, and the database enforces it.
- **No escalation.** Only someone who may `share` can grant, and nobody can grant a role that permits
  more than they may do themselves.
- **Not visible means not found.** Someone who may not view a record gets 404, as today. 403 is only
  for someone who can see the record but may not perform this action.
- **Expiry is part of the check.** A grant may have an `expires_at`. The check compares it with the
  transaction's time, so an expired grant stops working at once, without waiting for a cleanup job.
- **Changing a published record is publishing.** An edit to a published record goes live at once,
  so it needs both `edit` and `publish`. The same holds for linking a schema to a published record
  or unlinking one. An editor alone changes drafts only. *(Proposal from the code review.)*

## Transactions: decide and act as one

The point of a transactional system: no request may act on a right that was revoked while it was
running, and no change of access may happen without its audit record. Both follow from three rules.

1. **Lock, then decide.** A handler that changes a record starts a transaction and locks the record
   row (`FOR UPDATE`, as `update` and `publish` already do). It reads the caller's grants for that
   record in the same transaction, decides, then writes. The grants are read in a **separate
   statement after the lock**, never joined into the `SELECT … FOR UPDATE`. Under Postgres's default
   `READ COMMITTED`, a statement that waits for a lock re-checks only the locked row when it gets
   it, while joined rows come from the snapshot taken before the wait. A grant revoked during that
   wait would still be seen. A new statement after the lock takes a fresh snapshot and sees the
   revoke.
2. **Changes of access lock the same row.** Granting, revoking, accepting an invitation and changing
   owners all lock the record row first. Per record, edits and access changes are therefore
   serialized: either the revoke commits first and the edit is refused, or the edit commits first and
   the revoke waits for it. There is no window in between.
3. **Everything that belongs together commits together.** Each of these is a single transaction:
   - a grant change and its row in `access_events`;
   - a new record and its first owner;
   - an invitation and the email that announces it. The email goes into an `outbox` table in the
     same transaction and is sent after commit, so an email is never sent for an invitation that was
     rolled back.

```mermaid
sequenceDiagram
    actor Editor
    actor Owner
    participant API as fair-data-point-server
    participant PG as Postgres

    Editor->>API: PUT /resources/R
    API->>PG: BEGIN
    API->>PG: SELECT resource R FOR UPDATE
    Owner->>API: DELETE /resources/R/grants/G
    API->>PG: BEGIN
    API->>PG: SELECT resource R FOR UPDATE
    Note over PG: The revoke waits on the lock the edit holds
    API->>PG: Read the editor's grants on R
    API->>API: decide(editor, edit, R): allowed
    API->>PG: UPDATE resource R
    API->>PG: COMMIT
    API-->>Editor: 200 OK
    Note over PG: Lock released, the revoke continues
    API->>API: decide(owner, share, R): allowed
    API->>PG: DELETE grant G and INSERT access event
    API->>PG: COMMIT
    API-->>Owner: 204 No Content
    Editor->>API: PUT /resources/R
    API->>PG: BEGIN, lock R, read grants: none left
    API->>PG: ROLLBACK
    API-->>Editor: 404 Not Found
```

**Lists follow the same rules in SQL.** A list never fetches "allowed ids" first. The condition is
part of the one query that filters, orders, counts and pages (the repo's paging rule):

```sql
WHERE r.state = 'published'
   OR EXISTS (SELECT 1 FROM resource_grants g
              WHERE g.resource_id = r.id
                AND g.subject = $me
                AND (g.expires_at IS NULL OR g.expires_at > now()))
```

The page and its total come from the same snapshot, so they always agree.

**Between services there are no distributed transactions.** Each service is the only authority over
its own records. When one application acts for a user on another, for example an external form tool
publishing to the FAIR Data Point, it passes the user's identity with Keycloak token exchange
(RFC 8693): a token with the same `sub` and the receiving service's audience. The receiving service
decides for itself. Shared service API keys for actions taken on a user's behalf are not allowed.

## Sharing: invite, accept, expire, revoke

A colleague usually has no account in the service yet, so the service does not know their `sub`.
Searching Keycloak's user list would need admin credentials in the service and would expose the whole
directory, so sharing starts with an email address.

```mermaid
stateDiagram-v2
    [*] --> Invited: owner shares by email
    Invited --> Active: signed-in user with the same verified email accepts
    Invited --> Lapsed: not accepted within the time limit
    Invited --> Withdrawn: owner cancels
    Active --> Active: role changed
    Active --> Expired: expires_at reached
    Active --> Revoked: owner revokes
    Lapsed --> [*]
    Withdrawn --> [*]
    Expired --> [*]
    Revoked --> [*]
```

Each arrow is one transaction that locks the record and writes an `access_events` row.

Rules for invitations:

- Only a signed-in user whose **verified** email equals the invited address can accept. A forwarded
  link gives nothing.
- The link is single-use and has a time limit. Only a hash of its token is stored.
- An invitation cannot give more than the inviter may give.
- On acceptance the email address is deleted and only the `sub` remains.

## The shared `access` crate

A new crate, `crates/access`, sits next to `auth-core` with one responsibility: the decision and the
sharing rules, as pure functions with no database and no HTTP. This keeps it trivially testable and
usable by a service whose store is not Postgres (the data request service stores in Dataverse).

What it contains, as a concept:

- A trait each service implements for each kind of resource: its actions, its record roles, which
  role permits which action, and which global role overrides.
- `decide(principal, action, access) -> Allow | Forbidden | NotFound`. `access` holds what the
  service read inside its transaction: whether the record is published, and the caller's active
  record roles on it.
- `permissions(principal, access) -> set of actions`, for the API response.
- The sharing rules as checks, again pure: may this principal grant this role, would this change
  remove the last owner, is this invitation acceptable for this principal.

What it deliberately does not contain:

- role names (each service declares its own);
- SQL or table names (each service owns its migrations);
- anything Keycloak-specific (that stays in `keycloak-auth`).

What each service adds:

- its enums and the role-to-action table;
- the tables and migrations;
- the transaction, lock and query in each handler;
- the endpoints and DTOs, with `permissions` in each resource DTO so the generated TypeScript types
  carry it to the client.

## Data in the FAIR Data Point

| Table | Fields | Notes |
| --- | --- | --- |
| `resource_grants` | `resource_id`, `subject`, `role`, `granted_by`, `granted_at`, `expires_at` | Primary key (`resource_id`, `subject`, `role`). `owner` is a role here too, backfilled from `owner_subject`, so co-ownership needs no extra table. Deleted with the record. |
| `invitations` | `id`, `resource_id`, `email`, `role`, `token_hash`, `invited_by`, `expires_at`, `state` | The email is cleared on acceptance or lapse. |
| `access_events` | `resource_id`, `subject`, `role`, `event`, `by`, `at` | Append-only audit trail of every access change. Needs a retention period. |
| `outbox` | `id`, `kind`, `payload`, `created_at`, `sent_at` | Emails to send after commit. The payload holds no more than the email needs. |

`created_by` on the record stays as provenance; ownership is in `resource_grants`. A `subject` is
stable only while the same identity provider issues it; the caveat already noted on
`owner_subject` applies.

## In the client

- The client shows buttons and routes from `permissions` on each record, for example
  `record.permissions.includes('edit')`. It does not test role names for record actions.
- `schema-permissions.ts`-style role checks stay only for global actions that are not about one
  record (may this person create a schema at all).
- Sharing gets one dialog on the record page: who has access, with which role, until when; add by
  email; change or revoke. It is shown only when `permissions` contains `share`.
- E2E coverage ships with it, per the repo rule: share, accept as a second seeded user, edit, revoke,
  and the refused edit after revoking.

## Security requirements

- **Complete token validation.** `KEYCLOAK_AUDIENCE` becomes required in every server, read with
  `.context(…)?` like every other setting, never `.ok()`.
- **One decision point.** No handler compares subjects or role names itself. A check outside
  `access::decide` is a review finding.
- **No escalation and no orphaned records.** Enforced by the crate's rules and, for the last owner,
  by the database.
- **Audit every access change** in `access_events`. Never log tokens, claims or record contents,
  following `keycloak-auth`.
- **Show people sparingly.** Who has access to a record is shown only to someone who may share it, by
  display name, never by `sub` or email.

## Tests

- **The crate.** A table-driven matrix: every caller (each record role, `admin`, a stranger who is
  signed in, an anonymous caller) against every action, on a draft and on a published record. Plus
  the sharing rules: escalation, the last owner, invitations with the wrong email, an unverified
  email, a second use and an expired link.
- **The service.** Integration tests against Postgres:
  - a list returns exactly the owned, granted and published records, with a matching total;
  - an expired grant gives nothing;
  - a revoke that runs at the same time as an edit leaves no window (two connections, as in the
    sequence diagram);
  - a rolled-back invitation leaves no outbox row.
- **E2E.** The sharing flow above, in Playwright, with two seeded users.

## Steps

Six steps, each its own pull request; the tracker is [Remaining Work](remaining-work.md).

## Open questions

1. **Does a share cover what is inside a record?** Should a grant on a catalog also cover the
   datasets in it, or does every record stay separate? Separate is simpler and leaks less.
2. **The review step.** Is `review` read-and-comment for now, or does it come with a formal
   draft → ready → approved workflow?
3. **Atomicity in Dataverse.** Dataverse has no transactions spanning requests. Changes that belong
   together go in one `$batch` changeset, which Dataverse applies atomically. Is that enough for
   co-applicants, or do they stay out of scope until the request process is settled with Health-RI?
4. **Retention.** How long are `access_events` and lapsed invitations kept?
5. **Sharing with an organisation.** Should it be possible to share with "everyone at hospital X"
   (a Keycloak group) instead of person by person? Not now. Keep `subject` open to a group
   identifier later rather than building it in advance.
6. **Should an owner be able to leave?** May an owner remove themselves when another owner remains,
   and may an admin transfer ownership when someone leaves their organisation?
