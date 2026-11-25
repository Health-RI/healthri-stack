# PO Box: design decisions

PO Box is a chat for Product Owners. A Product Owner picks a product, describes the work, and gets
Jira ticket drafts in the Implementation Team's templates (spike, task, user story, bug). When the
drafts are right, the Product Owner creates them in Jira from the same screen, as themselves.

It is two projects, following the repo's pair pattern: `apps/po-box-client` (Angular) and
`apps/po-box-server` (Rust, axum). **Neither exists yet.** This document records the decisions and
the plan, so later work builds on them instead of deciding them again. A first prototype ran as a
claude.ai artifact; it proved the templates and the prompt, and is replaced by this app.

## Decisions

**Who can use it.** Keycloak login (realm `healthri`, a new public + PKCE client with an audience
mapper). Using the app needs the `product-owner` realm role. The role name is a constant in the
server's own code, next to what it protects, not a method on `Principal`. The Keycloak user must
have a **verified email**: it is how the Jira user is found.

**One Claude account for everyone.** The server holds one Anthropic API key (an env var, no
fallback). Product Owners need no Claude account. The key belongs to an Anthropic workspace used
only for this app, with a spend limit set in the Anthropic Console. That limit is the hard stop;
everything below is on top of it.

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

## Putting the Product Owner on the Jira ticket

The server creates issues with a dedicated **Atlassian service account** (not a person's token).

1. **Reporter = the Product Owner.** The server takes the email from the validated Keycloak token,
   never from the request body, and looks the user up in Jira. It requires exactly **one active
   Atlassian user** with that email. Jira then shows the Product Owner's name and avatar and notifies
   them. **No match, or more than one: creation is blocked** with a clear message. The ticket is
   never created as the service account instead.
2. The Product Owner is added as a **watcher**, and the ticket gets the label `po-box`.
3. Personal data is not copied into the description. The reporter field already links to the
   profile, and duplicated free text is hard to remove later.

The service account needs, on each mapped project: Browse Projects, Create Issues, Modify
Reporter and Manage Watchers; and globally "Browse users and groups". **Verify these against the
real Jira.** The first Jira step must also prove that lookup by email works for this service
account, because Atlassian privacy settings can hide emails.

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

| Endpoint                            | Purpose                                                                                                                                   |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /me`                           | identity and roles from the token                                                                                                         |
| `GET /products`                     | the configured products (bounded, not paged)                                                                                              |
| `GET /templates`                    | the ticket type templates                                                                                                                 |
| `POST /chat`                        | `{product_id, messages, drafts}` to `{reply, drafts}`: one turn; the server keeps nothing between turns                                   |
| `GET /products/{id}/epics`          | the product's open epics, paged and searchable (`q`, `page`, `page_size`)                                                                 |
| `POST /products/{id}/epics/suggest` | `{draft}` to `{epic}`: the epic the assistant would pick, only ever one from the list                                                     |
| `POST /tickets/preview`             | runs the checks creation runs (draft complete, issue type, epic, reporter match) and returns `ready` and the `problems`, creating nothing |
| `POST /tickets`                     | creates the issue with the confirmed epic, as the Product Owner; returns Jira key and URL                                                 |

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
- A body size limit on the server; the Jira token and the Anthropic key are env vars, never
  committed, and are never printed (`Secret` hides its `Debug` output). Secret scanning is GitHub's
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
Never the chat text, drafts, JWTs or claims, following `keycloak-auth`'s pattern.

## Testing

Server tests run against stand-ins, as the other services do: `tools/jira-mock` (create issue, user
search, epics; it also has the watchers call, which the server does not use), `tools/anthropic-mock` and a fixture for the GitHub fetch. Each mock's
crate doc says what it does not prove. One manual smoke test creates a ticket in a Jira sandbox
project. The client gets unit tests for its services and a Playwright spec for the flow: pick a
product, chat, see the draft, confirm the epic, create.

## Plan

Split by structure, as stacked PRs, each reviewable on its own. Nothing is usable end to end until
PR 3.

1. **Scaffold.** Both Nx projects, the Keycloak client and `product-owner` role, `.env.example`,
   auth wiring, the products config loader, the template constants and `GET /templates`, and a
   login-only e2e smoke test.
2. **Server API.** `/chat` with structured outputs, the epic list, the
   preview and create endpoints, the ADF renderer, the Jira and Anthropic clients, `jira-mock` and
   `tools/anthropic-mock`, and token-usage logging.
3. **Client.** The chat, template and draft cards, product picker, epic picker, the confirm step,
   the data-protection notice, and the e2e flow.
4. **Integration and hardening.** The personal-data warning is built, as its own PR on top of the
   client. Still to do: product context from GitHub (waiting on the path allowlist below) and the
   Jira sandbox smoke test.

## Still open

- Hosting is out of scope for now. The app will be dockerized later.
- The Atlassian service account and its permissions (in progress).
- Whether the $10 is a total or a monthly budget.
- The path allowlist per product.

## What we left out

- Per-user Atlassian OAuth: it would need a stored refresh token per user, which conflicts with a
  stateless server.
- Storing drafts on the server: browser only, by decision.
- Letting the model call tools or write to Jira directly.
- The apps in this repo as products: not in the initial list.
