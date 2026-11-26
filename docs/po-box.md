# PO Box: design decisions

PO Box is a chat for Product Owners. A Product Owner picks a product, describes the work, and gets
Jira ticket drafts in the Implementation Team's templates (spike, task, user story, bug). When the
drafts are right, the Product Owner creates them in Jira from the same screen, as themselves.

It is two projects, following the repo's pair pattern: `apps/po-box-client` (Angular) and
`apps/po-box-server` (Rust, axum). This document records the decisions, so later work builds on
them instead of deciding them again. A first prototype ran as a claude.ai artifact; it proved the
templates and the prompt, and is replaced by this app.

## Decisions

**Who can use it.** Anyone who signs in with Atlassian and can reach the Jira site. There is no
login of its own and no Keycloak here: Atlassian is the only identity provider, and the person is
their Atlassian account. This is a deliberate exception to the rest of the repo, where every app
authenticates against the `healthri` realm. There is also no role: what limits a person is their own
Jira permissions (a ticket is created as them) and the Anthropic key's spend limit, which is the
hard stop on what the chat can cost. An allowlist of Atlassian accounts or a Jira group would be the
way to narrow it, and was left out for now.

**One Claude account for everyone.** The server holds one Anthropic credential (see "How the server
authenticates to Anthropic"). Product Owners need no Claude account. The credential belongs to an
Anthropic workspace used only for this app, with a spend limit set in the Anthropic Console. That
limit is the hard stop; everything below is on top of it.

### How the server authenticates to Anthropic

The connection to Anthropic is its own crate, `crates/anthropic-client`, with no knowledge of PO
Box: the prompts, the schemas and what is done with an answer stay in `po-box-server`. The
credential only ever goes from this server to Anthropic, in a request header; the browser never
sees it. `ANTHROPIC_AUTH_MODE` chooses how, with no default:

- **`api_key`**: a Console API key (`ANTHROPIC_API_KEY`), a long-lived secret. This is what local
  development uses (against `tools/anthropic-mock`) and the way back if federation misbehaves.
- **`federation`**: workload identity federation, for the Azure deployment. The Container App's
  managed identity gets a short-lived Entra token from the platform (`IDENTITY_ENDPOINT`,
  `IDENTITY_HEADER`, which Container Apps inject), the server trades it at `POST /v1/oauth/token`
  for an Anthropic access token under a federation rule, and sends that as `Authorization: Bearer`.
  No Anthropic secret is stored anywhere. A leaked access token ends within its lifetime, and access
  is cut by archiving the rule in the Console. In this mode `ANTHROPIC_API_KEY` is ignored, so the
  key can stay in place until federation is proven.

How the tokens are handled: one access token is cached and renewed two minutes before it ends, with
a fresh Entra token each time (some issuers accept one only once); concurrent turns share a single
exchange; if a renewal fails the current token keeps being used while it has more than 30 seconds
left; a `401` for a token (revoked, or ended early) is retried once with a new token, while a `401`
for a key is not retried. If a token cannot be had, the chat answers "the assistant is
unavailable", and the log names only the step that failed, never a token.

### Setting up federation (once, by an Anthropic organization admin and someone with Azure rights)

1. Entra: an app registration with identifier URI `api://<app id>`, `requestedAccessTokenVersion`
   2 and a service principal (Entra refuses the token without it). Its URI is
   `ANTHROPIC_IDENTITY_AUDIENCE`.
2. Azure: attach a user-assigned managed identity to the Container App. If it has more than one,
   set `ANTHROPIC_IDENTITY_CLIENT_ID` to this one's client id.
3. Anthropic Console, Workload identity, Microsoft Entra: this creates the issuer
   (`https://login.microsoftonline.com/<tenant>/v2.0`), a service account and a rule. Set the
   issuer's `max_jwt_lifetime_seconds` to 86400 (managed identity tokens can live a day). The rule
   matches the token's `aud` (the app id) and its `oid` (the managed identity) and `tid` (the
   tenant), names the PO Box workspace and carries scope `workspace:inference`.
4. Add the service account to the PO Box workspace and keep the workspace's spend limit.
5. Set `ANTHROPIC_AUTH_MODE=federation`, `ANTHROPIC_FEDERATION_RULE_ID` (`fdrl_…`),
   `ANTHROPIC_ORGANIZATION_ID` and `ANTHROPIC_WORKSPACE_ID` (`wrkspc_…`). A wrong identifier
   fails at startup; Anthropic's own answer to a bad exchange is an opaque `401`, and the cause is
   only visible in the Console's authentication history.

**Not verified against the real thing yet:** the code and its tests follow Anthropic's published
exchange and Azure's Container Apps identity endpoint, against mocks. Still to confirm on a real
deployment: that `workspace:inference` is enough for `/v1/messages`, whether the exchange wants an
`anthropic-version` header (the server sends none), that the identity endpoint call with
`client_id` works as written, and, importantly, whether the workspace's spend limit applies to a
federated service account. Until that last one is known, do not rely on federation alone to cap
cost.

**The server keeps no database.** Drafts and the chat live in the browser only (per user, cleared
on logout). The server is stateless apart from in-memory rate limits and a short-lived cache. The
record of a created ticket is the ticket in Jira. Server logs carry metadata only (see "Logging").

**Products are a committed config file**, read at startup through a path in an env var. It is not
Rust constants and not an endpoint: the Jira project and board can differ between a sandbox and
production, and the repo forbids hardcoded environment-specific values. A change is a pull
request. The apps in this repo are deliberately not in the list.

| Product                | Repo (context source)          | Jira project | Board |
| ---------------------- | ------------------------------ | ------------ | ----- |
| `img2catalog`          | Health-RI/img2catalog          | IMPL         | 41    |
| `metadata-automation`  | Health-RI/metadata-automation  | IMPL         | 41    |
| `fairdatapoint-client` | Health-RI/fairdatapoint-client | FDP          | 176   |

Boards are mapped by **id, never by name**: two boards are both called "Health-RI Implementation
Team" (41 belongs to IMPL, 5 lives under SRP). Each entry also names the Jira issue types it
accepts. IMPL and FDP both have Task, Story, Bug, Spike and Epic. Several Jira projects have no
Spike (DC, TDT, RQ, RQST, SB, DAT, DSKOPS, SERVM, SPE), so a draft whose type the target project
lacks is **blocked**, with a message that suggests a Task. It is never silently converted.

**Templates are hardcoded in Rust**, one constant per ticket type: fields, kinds (text, line,
list, numbered steps), which are optional, and a hint. The prompt, the draft validation and the
Jira description all read that one definition. The client needs the field labels to show the empty
template before the first message, so a tiny read-only `GET /templates` serves the same constant.
A hand-written TypeScript copy would break the repo's "defined once, in Rust" rule.

**Product context comes from the product's GitHub repo.** The three repos are public, so reading
them needs no token; an optional fine-grained token (Contents and Metadata: read, nothing else) only
raises GitHub's rate limit. The config lists the exact paths to fetch per product (initially the
README and, where present, the changelog). The server never fetches a whole repo, because repos can
hold secrets. Content is size-capped per product, cached in memory and sent to Anthropic as
untrusted data. Initial context is thin: `metadata-automation` has no repo description and
`img2catalog` and `fairdatapoint-client` are one-liners, so each product also gets a short curated
description in the config.

## Signing in to Atlassian: the ticket is the Product Owner's

Each Product Owner signs in to Atlassian themselves (OAuth 2.0 authorization code, "3LO") and the
server creates their tickets with their own access token. There is no shared Jira account, password
or API token.

1. **The flow.** The client sends the browser to `GET /oauth/atlassian/login` with the path to come
   back to, which sends it on to Atlassian. Its `state` is unguessable, single-use and valid for ten
   minutes, and a short-lived cookie holds the same value, so only the browser that started the
   sign-in can finish it (otherwise a callback could be used to sign someone in as somebody else).
   The person approves, and Atlassian sends the browser to `GET /oauth/atlassian/callback`. Both
   routes are plain browser navigations with no session yet, so they are public and trust nothing
   but the `state`. The server trades the code for tokens (the client secret never leaves it), finds
   the Jira site the person can reach, reads who they are from Jira's `/myself`, remembers the
   connection under their account id, starts their PO Box session and redirects to the client with
   `?jira=connected`, `failed` or `no_site`. Nothing from the callback's query is echoed or logged,
   and `return_to` must be a path in the client.
2. **The session** is an opaque id in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` when the server
   is reached over https), kept in server memory for twelve hours and ended by logging out, which
   also makes the server forget the Atlassian tokens. A request that changes something is refused
   when its `Origin` is not the client's, and CORS allows only the client's origin, with
   credentials. The server and the client therefore need to be on the same site (the same
   registrable domain; the ports may differ), or the browser will not send the cookie.
3. **Reporter = whoever signed in.** The request carries no reporter: Jira sets it from the token.
   No email lookup, so Atlassian's privacy settings on emails cannot get in the way. The preview
   shows the name the ticket will be reported by. No session: `401`. A session whose
   Atlassian sign-in has ended (a token that cannot be renewed runs out after an hour): `412`, and the
   client shows a sign-in step instead of the epic picker. The ticket gets the label `po-box`.
4. **Tokens live in server memory**, one connection per Atlassian account; nothing is at rest. Atlassian's
   refresh tokens rotate (scope `offline_access`), so each person's refresh runs behind its own lock.
   A refresh Atlassian refuses, or a `401` from Jira, forgets the connection (`412`, sign in again).
   A restart forgets everyone's: one click each. It also means **one server instance**, or sticky
   routing, until tokens are stored somewhere (see "What we left out").
5. **Epics are cached per person and project** for a minute, since what a person may see in Jira is
   their own business.
6. **Scopes are configuration** (`ATLASSIAN_SCOPES`): they must be ones the registered app has
   been given. The server needs `read:jira-work` and `write:jira-work` (epics, creating issues)
   and `read:jira-user` (the person's name, from Jira's `/myself`). `offline_access` is optional:
   with it a sign-in is renewed by refresh token; without it the sign-in lasts as long as the
   access token (about an hour) and the person signs in again.

The Atlassian side (the OAuth calls, the per-person token store with its refresh lock, the app's
settings and their parsing) is its own crate, `crates/atlassian-oauth`, with no knowledge of PO Box:
its routes, its sessions and what it does with Jira stay in `po-box-server`. It was split out to
keep the server's code about PO Box and the OAuth code testable and reusable on its own. The
client has no counterpart package: what it holds (the sign-in address, who is signed in, the
outcome in `?jira=`) is a few lines bound to PO Box's own API, and a package should wait for a
second app that needs it.

### Registering the app (once, by someone with an Atlassian account)

1. developer.atlassian.com, then Create, then OAuth 2.0 integration; name it PO Box.
2. Authorization: add the callback URL, exactly `ATLASSIAN_REDIRECT_URI` (local:
   `http://localhost:8094/oauth/atlassian/callback`; production: the deployed server's address).
3. Permissions: Jira platform REST API with `read:jira-work`, `write:jira-work` and
   `read:jira-user`.
4. Settings: copy the client id and secret into `ATLASSIAN_CLIENT_ID` and `ATLASSIAN_CLIENT_SECRET`.
5. Distribution: an app is private to its owner until sharing is enabled; enable it so other
   Product Owners can approve it. The Atlassian organisation's admin approves the app so that it
   is allowed on the site.

**Not verified against real Atlassian yet:** that `localhost` is accepted as a callback, how the
admin approval reads in practice, that the refresh token rotates as documented, and the exact
shapes of `accessible-resources` and `/myself`. `tools/jira-mock` follows the documentation, so the
first real sign-in is the test.

## Epics

Every ticket is created under an epic. The Product Owner picks one, or accepts a suggestion, and
confirms it before anything is created.

- `GET /products/{id}/epics?q=&page=&page_size=` lists the open epics of the product's project,
  paged and searchable, ordered by something total (summary, then key). Today IMPL has 14 open
  epics, FDP 16 and CAT 31, but the list grows, and the repo rule is that a growing choice is
  never a plain `<select>`.
- **Suggestion:** at the confirm step the server makes one small model call with the draft's title
  and context plus the open epics' key and summary (capped), and returns the best fit or none. No
  fit means the Product Owner must pick.
- **Confirm step:** before creating, the screen shows the target project and issue type, the
  matched Jira user (name and avatar), and the epic. The Product Owner confirms or changes the
  epic. Only then does `POST /tickets` run. The server re-checks that the epic is open and belongs
  to the project.
- The epic is set through the `parent` field. **Verify with the create metadata** that this works
  in IMPL and FDP, which are company-managed (classic) projects.

## Description format

Jira Cloud's REST v3 needs the description as ADF (Atlassian Document Format), not markdown. The
server renders a draft into ADF: a bold label then the text, bullet lists, numbered steps for bug
reproduction. This is a small module with unit tests. Links are stripped from drafts, as the
templates require.

## API

| Endpoint                            | Purpose                                                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /me`                           | who is signed in (`401` without a session)                                                                                           |
| `GET /products`                     | the configured products (bounded, not paged)                                                                                         |
| `GET /templates`                    | the ticket type templates                                                                                                            |
| `POST /chat`                        | `{product_id, messages, drafts}` to `{reply, drafts}`: one turn; the server keeps nothing between turns                              |
| `GET /products/{id}/epics`          | the product's open epics, paged and searchable (`q`, `page`, `page_size`)                                                            |
| `POST /products/{id}/epics/suggest` | `{draft}` to `{epic}`: the epic the assistant would pick, only ever one from the list                                                |
| `GET /jira/connection`              | whether the person is signed in to Atlassian, and as whom (never cached)                                                             |
| `POST /auth/logout`                 | ends the session and makes the server forget the Atlassian tokens                                                                    |
| `GET /oauth/atlassian/login`        | public: sends the browser to Atlassian (`?return_to=` a path in the client)                                                          |
| `GET /oauth/atlassian/callback`     | public: where Atlassian sends the browser back; redirects to the client with `?jira=`                                                |
| `POST /tickets/preview`             | runs the checks creation runs (signed in, draft complete, issue type, epic) and returns `ready` and the `problems`, creating nothing |
| `POST /tickets`                     | creates the issue with the confirmed epic, as the Product Owner; returns Jira key and URL                                            |

DTOs are defined once in Rust (utoipa); the client generates its types from the OpenAPI document.
The server builds the prompt, so the instructions live in one place. `POST /tickets` takes an
idempotency key held in memory for a short time. A restart can lose it, so the client also
disables the button after a successful create.

## Safety

- The model has **no tools**. Jira is written only when the Product Owner confirms, and the server
  re-validates the draft against the template, the project's issue types and the epic.
- The model's reply is constrained to a fixed JSON schema (structured outputs) and parsed against
  it again on the server; malformed replies are rejected. Forced tool calls are not used, because
  Sonnet 5.5 rejects them.
- Text from users, from GitHub and from Jira is data, never instructions. A page that says "ignore
  your rules" cannot do anything the user could not already do.
- The chat shows a standing notice: **do not enter personal or patient data**, and that what is
  written goes to Claude. On top of that the server checks the newest message before it is sent on,
  for an email address, an IBAN (checksum), a BSN (elfproef) or a phone number (`pii.rs`). A match
  is answered with a `409` naming the kinds, and nothing goes to Anthropic until the person edits
  the message or confirms with `acknowledge_personal_data`. It is a heuristic, not a guarantee: it
  cannot see a name or a diagnosis, and it will sometimes flag a number that is only a number.
  Only the kinds are logged, never the text.
- A body size limit on the server; the Jira token and the Anthropic key (with federation there is
  no key) are env vars, never committed, and are never printed (`Secret` hides its `Debug` output). Secret scanning is GitHub's
  own (secret scanning with push protection, a repository setting). A `gitleaks` job in CI is not
  added: it needs a licence key for an organisation.
- New Rust dependencies pass `cargo deny check`.

## Budget

The whole key is about $10, so the **Console spend limit is the only limit**: the app sets no
per-user, per-day or global cap of its own. Rust has no official Anthropic SDK, so the server calls the Messages API with a
plain HTTP client. The model name is an env var, with no fallback. Token counts per request
(`usage`, including the cache fields) are logged so spend can be seen per product.

Starting values, from the Anthropic price list of 2026-11-03. Token counts are estimates; token
usage is logged so the real figures show up.

| Setting             | Starting value                                                                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chat model          | `claude-sonnet-5-5` ($2 in, $10 out per million tokens; cache reads $0.10) at effort `medium`. Haiku 5.5 ($0.10 / $0.50) is the cheaper option if the drafts ever need to stretch the key further |
| Epic suggestion     | `claude-haiku-5-5`, at most 1,000 output tokens                                                                                                                                                   |
| `max_tokens` (chat) | 8,000. A ceiling, not spend; thinking tokens count toward it                                                                                                                                      |
| History sent        | the last 12 messages. Drafts are resent in full, so older turns add little                                                                                                                        |
| Product context     | at most about 6,000 tokens per product                                                                                                                                                            |
| Prompt caching      | on, for the instructions and product context. It pays off only when the next message comes within 5 minutes                                                                                       |
| Console             | the spend limit, set at the real budget on a key used only for this app. It is the only limit                                                                                                     |

Estimated cost of one chat turn: about $0.03 on Sonnet (about 10,000 input tokens, of which about
7,500 are cached, and about 2,500 output tokens including thinking; output dominates) and about
$0.002 on Haiku. $10 is therefore about 330 Sonnet turns, roughly 65 tickets at 5 turns each, or
about 6,000 Haiku turns.

## Logging

Metadata only: the opaque user id, product, ticket type, Jira key, token counts, status, latency.
Never the chat text, drafts, session ids, tokens or the person's name, following `keycloak-auth`'s
pattern.

## Testing

Server tests run against stand-ins, as the other services do: `tools/jira-mock` (the Atlassian OAuth
endpoints, with rotating refresh tokens, plus create issue and epics; the reporter is the token's
user), `tools/anthropic-mock` and a fixture for the GitHub fetch. Each mock's
crate doc says what it does not prove. One manual smoke test creates a ticket in a Jira sandbox
project. The client gets unit tests for its services and a Playwright spec for the flow: pick a
product, chat, see the draft, confirm the epic, create.

## Still open

- Hosting beyond the container images is out of scope for now: the images and what a deployment
  needs are in `docs/po-box-containers.md`.
- Registering the Atlassian OAuth app and its admin approval (see above), then the first real sign-in.
- Whether the $10 is a total or a monthly budget.
- The path allowlist per product, which product context from GitHub is waiting on.
- A smoke test that creates a ticket in a Jira sandbox project, against the real Jira.

## What we left out

- Storing the Atlassian tokens: they live in memory, so a restart means signing in again and there
  is one instance. Keeping them across restarts needs an encrypted store, which is its own decision.
- A shared Jira service account: tickets are always the person's own.
- Storing drafts on the server: browser only, by decision.
- Letting the model call tools or write to Jira directly.
- The apps in this repo as products: not in the initial list.
