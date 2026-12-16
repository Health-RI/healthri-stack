<!-- nx configuration start-->
<!-- Leave the start & end comments to automatically receive updates. -->

# General Guidelines for working with Nx

- For navigating/exploring the workspace, invoke the `nx-workspace` skill first - it has patterns for querying projects, targets, and dependencies
- When running tasks (for example build, lint, test, e2e, etc.), always prefer running the task through `nx` (i.e. `nx run`, `nx run-many`, `nx affected`) instead of using the underlying tooling directly
- Prefix nx commands with the workspace's package manager (e.g., `pnpm nx build`, `npm exec nx test`) - avoids using globally installed CLI
- You have access to the Nx MCP server and its tools, use them to help the user
- For Nx plugin best practices, check `node_modules/@nx/<plugin>/PLUGIN.md`. Not all plugins have this file - proceed without it if unavailable.
- NEVER guess CLI flags - always check nx_docs or `--help` first when unsure

## Scaffolding & Generators

- For scaffolding tasks (creating apps, libs, project structure, setup), ALWAYS invoke the `nx-generate` skill FIRST before exploring or calling MCP tools

## When to use nx_docs

- USE for: advanced config options, unfamiliar flags, migration guides, plugin configuration, edge cases
- DON'T USE for: basic generator syntax (`nx g @nx/react:app`), standard commands, things you already know
- The `nx-generate` skill handles generator discovery internally - don't call nx_docs just to look up generator syntax

<!-- nx configuration end-->

<!-- --8<-- [start:conventions] -->

## Documenting new conventions

When a standing convention or correction comes up while working in this repo — a coding
convention, a scaffolding step, a gotcha — write it into this file or the relevant skill under
`.claude/skills/`, not into Claude Code's private per-session memory. This repo is worked on by
a team, and only files checked into git are visible to everyone (and to every future agent
session); memory is local to one agent environment and isn't shared. Update the existing
relevant section or skill rather than only appending, so the docs stay a single coherent
source instead of accumulating stale, superseded, or contradictory guidance over time — see the
"Angular conventions" section below and the `angular-keycloak-app` skill for the level of
detail expected (a one-line pointer here, full detail and rationale in the skill).

## Pull requests

Branches, commits, merging and stacking follow `docs/development/git-workflow.md`. In short: name a
branch `feat/`, `fix/`, `hotfix/`, `chore/` or `docs/` plus what it changes, never a generated
`claude/...` name (an agent session that starts on one renames it before its first push); write the
PR title as the Conventional Commit it becomes on `main` (`feat(po-box-client): ...`), since every
PR is squash merged; and merge a stack of PRs bottom-up, one at a time, rebasing the next branch
onto `main` (`git rebase --onto`) after each merge.

Open a draft pull request early, as soon as a branch has something a reviewer could look at: the
threshold for a draft is low. A draft costs nothing, shows the work in progress, and lets the PR
description say what is still missing (screenshots, an e2e run). Mark it ready for review only
once it is complete.

AI-written code is still reviewed, tested and understood by a person, so a description must let a
reviewer check the change against its intent, not just read the diff. Every pull request
description states:

- **Intent**: what the change is meant to do and why, what was implemented, and how it is
  organised (which packages, folders and files own which part). A person checks this section, so
  keep it accurate rather than flattering.
- **How to test it**: the setup (services to start, the seeded user and data) and the exact
  commands or steps, whether automated or manual.

A pull request that changes what a person sees or does (a page, a component's appearance, a flow,
an error message, a layout at phone width) includes screenshots in its description, so a reviewer
can judge the change without checking the branch out.

- Show the screens that changed, before and after where something was replaced, and the states
  that matter (empty, error, a narrow window) when the change affects them.
- Take them from the running app, for instance with the Playwright MCP server (see the
  `e2e-playwright-testing` skill), logged in as the seeded user against seeded data. This is
  health-data infrastructure: never put real personal or health data, a token, or a URL carrying
  one in a screenshot.
- A change with nothing visible to show (a refactor, a test, a docs change, a server change with no
  screen) needs none; say in a line that it has no visual effect rather than leaving a reviewer
  wondering.
- Never commit screenshots to the repository just to host them (no branch, no contents-API upload):
  they would stay in its history. Save them outside the source tree and upload them with `gh`'s
  `--attach` flag (`gh` v2.99.0 or later, on `gh pr create`, `gh pr edit` and `gh pr comment`).
  It uploads each image to GitHub and puts its link in the body: a local path the body already
  references, such as `![Resource editor at phone width](./editor-phone.png)`, is replaced in place,
  and an image the body does not reference is appended at the end. Write the description to a file
  that references each screenshot by a relative path, then, from the folder holding both:

  ```bash
  gh pr edit <number> --repo health-ri/healthri-stack --body-file pr-body.md --attach ./editor-phone.png --attach ./editor-empty.png
  ```

  `--body-file` replaces the whole description, so the file is the complete description, not just
  the screenshots. Uploading needs write access to the repository and a `gh auth login` OAuth token
  or a personal access token; GitHub App tokens are refused.
- **On the person's own machine** (a local agent session), run that command yourself once the PR
  exists.
- **In a cloud session** (Claude Code on the web) it cannot work: the session's GitHub proxy only
  passes JSON API calls, so the binary upload is blocked (and its GitHub credential is most likely
  an app token, which the upload endpoint refuses anyway). Put the screenshots and the description file in
  one zip in the scratchpad, send it to the person (`SendUserFile`), and give them the exact
  `gh pr edit ... --attach ...` command to run from the unzipped folder. Say so plainly if a PR is
  still missing its screenshots.

## Code a reviewer can follow

A reviewer must understand what each file, function and test is for, and does not have to
reverse-engineer it.

- **No magic.** If the logic is not obvious from the code (a non-trivial algorithm, a workaround, a
  subtle ordering or security constraint), add a short comment or docstring saying what it does and
  why. If it still takes effort to follow, simplify it rather than explaining it away.
- **Tests state their intent.** A test's name says the behaviour it checks, and its assertions
  verify that behaviour, not an implementation detail. Cover unhappy paths (invalid input,
  forbidden, not found, failing dependency) as well as the happy one; a test that can only pass
  does not count.

## Separation of concerns

Maintain strict separation of concerns in all circumstances. Each module, component, function,
and layer should have a single, well-defined responsibility, and boundaries between them
(client vs. server, UI vs. business logic, domain logic vs. framework/infrastructure code)
should stay clean rather than blurred for short-term convenience. When in doubt, prefer the
option that keeps concerns cleanly separated over the one that's quicker to write.

**Configuration scoping is part of this.** A shared config file should hold only what's
genuinely common to everything that uses it; a value that's actually per-app, per-module, or
per-environment belongs scoped to that one thing, not accumulated into a shared file as a
growing list (an array that gains one more entry per app, a conditional keyed on project name,
etc.) — that list only ever grows, nothing stops app B from matching app A's entry, and every
consumer of the shared file pays for values it doesn't need. Prefer a parameterized shared
config over a shared config with an ever-widening allowlist: `eslint.angular.config.mjs`
exports a function taking the selector prefix as an argument, called once per app with that
app's own value, rather than a plain config object holding every app's prefix in one array —
see the `angular-keycloak-app` skill. The right scope is not always obvious; ask rather than
guess when it's unclear whether something belongs shared or scoped to one place.

## What this is

An Nx monorepo hosting several full-stack applications. Each application is a pair of
independently deployable projects:

- `apps/<name>-client` — an Angular (standalone components, esbuild) frontend.
- `apps/<name>-server` — a Rust (axum + sqlx/Postgres) backend.

Both halves of every pair authenticate against the same Keycloak realm (`healthri`), except PO Box,
whose people sign in with Atlassian alone and get a session cookie from its server (no Keycloak, no
role; see `docs/apps/po-box.md`). There is
currently one shared Rust library, `crates/keycloak-auth`, that both servers depend on for
validating Keycloak-issued JWTs, and two shared TS/JS libraries so far: `packages/shacl-form`
(framework-agnostic SHACL parsing/widget-derivation/serialization, used by
`metadata-point-client`'s `resource-editor`) and `packages/health-ri-theme` (the shared
CSS-custom-property theme + a few reusable UI primitives both client apps use — see the
`angular-keycloak-app` skill's "Shared styling" section for how an app wires itself up to it). Its claude.ai
design-system artifact is generated from the theme by `pnpm nx run health-ri-theme:design-system`
(deterministic; see that package's README for the docs folder and the publish step).
`packages/search-builder` (framework-agnostic filter rows and SPARQL generation) has an Angular
counterpart, `packages/search-builder-ui`, for the filter-row components both clients share.

Shared TS/JS libraries live under `packages/*` (per `pnpm-workspace.yaml`'s `packages: ['packages/*']`
glob). A library with actual TypeScript/runtime logic is scaffolded with `pnpm nx g @nx/js:library
packages/<name> --unitTestRunner=jest --bundler=none --linter=eslint --no-interactive` rather than
hand-rolled — the root `package.json`'s `name` (`@health-ri/source`) sets the workspace's npm
scope, which `@nx/js:library` reads to derive each new package's import path, so a freshly
generated library comes out as `@health-ri/<name>` automatically; don't rename it to something
else per-package. A package that's pure Sass/CSS with no runtime logic (like
`packages/health-ri-theme`) doesn't fit that generator — there's no per-package `package.json`
either, since it's consumed through Sass's own module system (`stylePreprocessorOptions`), not JS
import resolution — so it gets a hand-authored `project.json` instead, the same "no generator
fits this artifact type, so hand-write it" precedent this repo already uses for Rust crates.

Existing pairs: `metadata-point-client`/`metadata-point-server` (both ship as container images; settings, runtime config and probes in `docs/deployment/metadata-point-containers.md`; importing a Turtle file of many records, split by what the schemas target, in `docs/apps/metadata-point-import.md`),
`federated-catalog-client`/`federated-catalog-server`, `data-request-client`/`data-request-server`
(the national data request service; its server keeps no database of its own, Dataverse is the
system of record, and its analysis, decisions and plan are in `docs/apps/data-request-service.md`). The federated catalog's design decisions
(live querying rather than harvesting, no metadata vocabulary, structured search, catalogs of
catalogs) and its step-by-step plan are in `docs/apps/federated-catalog.md`; build on them rather than
re-deciding them. `portal-client`/`portal-server` is the national health data portal, a one-to-one
rewrite of healthdata.nl: its server has no database and serves static content files (a committed
crawl of the old site, regenerated with `node scripts/crawl-healthdata.mjs`) as a typed API; what it
is, how the content is modelled and what is still missing is in `docs/apps/portal.md`.
`ncp-sync-server` (no client) pushes an organisation's Piveau (HealthData@EU hub-repo) datasets to the
National Contact Point (a CKAN source is kept in the code but not wired in) and keeps the NCP-assigned identifiers; its decisions and plan are in `docs/apps/ncp-sync.md`.
`po-box-client`/`po-box-server` is PO Box: a chat in which a Product Owner describes work and gets Jira tickets drafted in the Implementation Team's templates, then creates them in Jira as themselves, signing in with Atlassian. Its server has no database and holds the one Anthropic API key; its decisions are in `docs/apps/po-box.md`, its container images in `docs/deployment/po-box-containers.md`. The Atlassian OAuth client and token store it uses are the shared crate `crates/atlassian-oauth`.

`tools/` holds Rust dev-tooling that's neither a deployable service (`apps/`) nor a shared
library another crate depends on (`crates/`) — currently `tools/seed-data`, which seeds
`metadata-point-server` with realistic development fixtures by driving its real HTTP API as an
authenticated client (see that tool's `main.rs` module doc for the full design and
`pnpm nx run seed-data:run` to use it), and `tools/dataverse-mock`, an in-memory stand-in for the
slice of the Microsoft Dataverse Web API that the data request service uses (see its crate doc for
what it does and, as importantly, doesn't prove; `crates/dataverse` is the client it mirrors), and
`tools/piveau-mock`, `tools/ncp-dispatcher-mock` and `tools/ckan-mock`, the same kind of stand-ins
for the Piveau, National Dispatcher and (unwired) CKAN APIs `ncp-sync-server` uses (its tests run against them too; see `docs/apps/ncp-sync.md`). `tools/jira-mock`, `tools/anthropic-mock` and `tools/github-mock` are the same for the Atlassian (OAuth sign-in and Jira Cloud), Anthropic Messages and GitHub (commit id and `.tar.gz` archive) APIs that `po-box-server` calls (its `tests/flow.rs` runs against them; see `docs/apps/po-box.md`). `po-box-server` also runs a pinned [Repomix](https://github.com/yamadashy/repomix) (Node) over a product's source to build the assistant's context: it is installed from `apps/po-box-server/repomix/`, a package with its own lockfile outside the pnpm workspace (so `pnpm outdated` at the root does not see it; upgrade it by hand, and `pnpm nx run po-box-server:install-repomix` installs it for local runs), and the container image carries it and Node. A `crates/`-vs-`apps/`-vs-`tools/` placement question
for a new Rust package should land in whichever of the three actually matches, not default to
`crates/` out of habit.

`scripts/` holds single-file Node and shell scripts: the checks and generators some Nx targets run
(`check-ui-imports.mjs`, `build-design-system.mjs`), the portal's one-off crawler, and
`start-metadata-point-dev.sh`, which starts the Metadata Point with its infrastructure in one command. Its
`README.md` lists each one, what runs it, and when something belongs there instead of `tools/`.

`docs/` is also an Nx project, `docs`, that builds its Markdown files into a site with Zensical,
the successor of Material for MkDocs (`pnpm nx serve docs`, `pnpm nx build docs`; see "Documentation site" in `README.md`). Each tab of
the site is a folder (`docs/apps/`, `docs/front-end/`, `docs/development/`, `docs/deployment/`), so
a new page goes in the folder of its tab and needs a line in the `nav` of `mkdocs.yml`: a page missing from it
fails `check-nav` (`scripts/check-docs-nav.mjs`), and a broken link or anchor fails the `--strict`
build, so either fails CI. Getting started and Conventions include `README.md` and the part of this
file between its `--8<--` markers.

For the details of how to extend either half of a pair (scaffolding steps, dependency gotchas,
the Keycloak wiring), use the `angular-keycloak-app` and `rust-axum-sqlx-service` skills in
`.claude/skills/` rather than re-deriving them — they capture conventions and mistakes already
resolved once in this repo. For e2e testing and interactively driving a running app's UI, use
the `e2e-playwright-testing` skill.

Every JSON DTO a server sends or accepts is defined once, in Rust — the paired client never
hand-writes a TypeScript mirror. Each server derives an `OpenAPI` document from its own structs
and handlers (`utoipa`/`utoipa-axum`) and each client generates its types from that document
(`openapi-typescript`); see the "Sharing DTOs" section of both the `rust-axum-sqlx-service` and
`angular-keycloak-app` skills for the full pattern (the `lib.rs`/`main.rs`/`export_openapi`-bin
split, the `generate-openapi`/`generate-types` Nx targets, and a real Nx caching gotcha already
hit and fixed once).

## Engineering philosophy

This repo is deliberately strict, security-first, and privacy-by-design. When in doubt, pick
the stricter option rather than the more convenient one — that's a standing preference here,
not just an initial setup choice.

**Reproducibility over convenience.** Every dependency is pinned to an exact version, not a
range: `.npmrc` sets `save-exact=true` so `pnpm add` never writes a `^`/`~`, every Rust
dependency in every `Cargo.toml` uses `=x.y.z`, and both Docker images in `docker-compose.yml`
are pinned by tag _and_ digest (`image:x.y.z@sha256:...`), not `latest` or a bare major version.
Nothing here should ever silently pick up a newer transitive version on a fresh install — an
upgrade is always a deliberate, reviewable diff. `pnpm` is the only permitted package
manager: `package.json` sets `packageManager` (Corepack-recognized) and a `preinstall` script
running `only-allow pnpm`, so `npm install`/`yarn install` fail loudly instead of producing a
second, inconsistent lockfile.

**Pinned exact, but never left behind.** Pinning is about controlling _when_ an upgrade
happens, not avoiding upgrades — staying on the current major version of every dependency is
part of the same strictness philosophy, especially for the pieces that matter most: Postgres,
Keycloak, Angular, and Nx. A pinned dependency that's quietly drifted a major version or more
behind latest is a standing liability (missed security fixes, harder eventual upgrades, EOL
runtimes) and defeats the point of pinning deliberately. Check for major-version drift with
`pnpm outdated` (JS/TS — read the `Latest` column, not just whether it flags anything) and
`cargo info <crate>` per dependency (Rust doesn't have a built-in "list outdated majors"
command); for Postgres and Keycloak, check the registry directly (`docker buildx imagetools
inspect <image>:<next-major>` for Postgres; quay.io's tag API for Keycloak, which doesn't use
traditional semver majors — every `X.Y.Z` bump is its own release line). As of the last audit
(2026-09-01): every Rust crate, Postgres (18.6), Keycloak (26.7.3), Angular (22, the latest
major — 23 only exists as canary/rc), and Nx (23) are current on their latest major version.
The one deliberate exception is **TypeScript, pinned to 6.0.x**: `@angular/compiler-cli`
hard-pins its `typescript` peer dependency to `>=6.0 <6.1` and `typescript-eslint` caps at
`<6.1.0`, so TypeScript 7 (a from-scratch native/Go rewrite) can't be adopted until Angular and
typescript-eslint support it upstream — don't attempt this upgrade until those peer ranges move.
Note that upgrading Postgres or Keycloak's _major_ version locally requires wiping the
docker-compose volume (`docker compose down -v`) since neither is binary-compatible with a data
directory from a different major version; that's fine for this disposable local-dev data, but
is exactly the kind of step a production upgrade would need to do properly (`pg_upgrade`,
Keycloak's own migration tooling) instead.

**CI checks only what a pull request affects, so `nx.json`'s `sharedGlobals` must be complete.**
`scripts/ci-nx.sh` runs `nx affected` on pull requests and `nx run-many` (everything) on main. Nx
decides what a changed file affects from the projects' inputs, so a root file that no input names
affects nothing and its checks are silently skipped. `sharedGlobals` lists the root files that
change every project's result (`tsconfig.base.json`, `package.json`, `.npmrc`, `jest.config.ts`,
`eslint.angular.config.mjs`, `rust-toolchain.toml`); `nx.json`, `pnpm-lock.yaml`, `Cargo.*`,
`eslint.config.mjs`, `jest.preset.js` and `stylelint.config.mjs` are already picked up by their
plugins or targets. A new root-level config file that a lint, test or build reads goes there. Check
it with `printf '\n' >> <file>; pnpm nx show projects --affected --base=HEAD` (then undo): an empty
list means the file is ignored. This is deliberately one short shared list of genuinely global files,
not a per-app allowlist.

**Linting is maximally strict, deliberately.** The root `eslint.config.mjs` layers
`typescript-eslint`'s `strict` + `stylistic` configs and `eslint-plugin-security`'s recommended
rules on top of Nx's base config; `eslint.angular.config.mjs` (imported by every `apps/*-client`
project) adds the Angular-specific rules below. The Rust workspace's root `Cargo.toml` sets
`[workspace.lints]` to `forbid` unsafe code and `deny` on `clippy::all`, with `pedantic` and
`nursery` at `warn` — every crate opts in via `[lints] workspace = true`, and every Nx `lint`
target still runs `cargo clippy -- -D warnings`, so in practice _every_ clippy diagnostic
(pedantic included) must be fixed or explicitly `#[allow]`'d with a one-line justification
comment, never silently ignored. The same rule applies to `eslint-disable` comments: always
give a reason. ESLint gets the same zero-tolerance treatment: every JS/TS project's `lint`
target is inferred by `@nx/eslint/plugin` (don't hand-write a `lint` target with its own
`executor` in a `project.json` — a project with an `eslint.config.mjs` gets one automatically;
an executor-less entry that only adds e.g. `dependsOn`, like both clients' `ui-imports`, merges
onto the inferred target and is fine), and `nx.json`'s `lint`
target default passes `--max-warnings=0` to it, so a warning fails the build just like an
error. That default is filtered to `@nx/eslint/plugin`'s targets on purpose: an unfiltered one
would also append the flag to the Rust crates' `nx:run-commands` clippy `lint` targets.

**E2E coverage ships with the feature, not after it, as a separately-requested extra.** A
change that adds a new route, page, or user-visible flow to an `apps/*-client` app isn't done
until `apps/<name>-client/e2e/` has a Playwright spec exercising it — see the
`e2e-playwright-testing` skill for the how-to (fixture setup via the API rather than the UI when
there's no UI yet to create it through, the auth-session-reuse pattern, etc.). Treat this the
same as the unit tests already expected alongside any new component: build it in the same
change, don't wait to be asked. This isn't hypothetical caution — `rdf_negotiation` and
`metadata-point-server`'s `sparql.rs` (see their own doc comments) each shipped a real content-
negotiation bug that every unit test and hand-written `curl` check missed, and only a real
Playwright browser session caught: a browser's default `Accept` header behaves differently from
anything a test double or `curl` sends by default. CI runs the Playwright suites only on pushes to
`main` and on a manual run of the `CI` workflow for a chosen branch, not on pull requests (they are
the costliest job), so run `pnpm nx e2e <client>` yourself, or dispatch the workflow for your branch,
before merging a UI change.

**Security tooling that actually runs, not just aspirational docs.** `deny.toml` configures
`cargo-deny` with an explicit _allow-list_ of OSS licenses (not a deny-list — anything not
listed fails closed) and RustSec advisory scanning; run `cargo deny check` before adding any
new Rust dependency. This is what caught a real, unpatched timing side-channel
(`RUSTSEC-2023-0071`) in the `rsa` crate that `jsonwebtoken`'s `rust_crypto` backend pulled in
transitively — every Rust crate now uses jsonwebtoken's `aws_lc_rs` backend instead precisely
because of that finding; don't switch it back to `rust_crypto`. On the JS/TS side,
`eslint-plugin-security` flags things like non-literal `RegExp`/`fs` calls; a suppressed finding
needs a disable comment explaining why the input isn't attacker-controlled, following the
example already in both `apps/*-client/src/app/app.config.ts`.

**Privacy by design, given the domain.** This is health-data infrastructure, so treat anything
resembling personal or health data as sensitive by default. Don't log full request/response
bodies, JWTs, or claims — `keycloak-auth`'s `AuthError`'s `tracing::warn!` deliberately logs
only the error variant's message, never the token or the parsed claims; follow that pattern for
new logging. Keycloak access tokens are audience-scoped per client (see the Auth flow notes
below) specifically so a compromised or leaked token from one app can't be replayed against
another service's API. When adding a new database table, default to storing the minimum fields
a feature actually needs and give thought to retention rather than keeping everything
indefinitely "just in case."

**No hardcoded strings or default fallback values in application code, anywhere.** Every
environment-specific value — connection strings, issuer URLs, ports, credentials, etc. — must
come from actual configuration (an env var in Rust, `environment.ts` in Angular) with nothing
silently substituted when it's missing. In Rust this means reading required config with
`.context("X must be set")?` (propagating a clear startup error), never
`.unwrap_or(...)`/`.unwrap_or_else(...)` with a literal fallback: a missing `DATABASE_URL`
should fail loudly on startup, not silently connect to a hardcoded-in-source database (which
also means credentials never end up committed in `main.rs`). `.env.example` is the right place
for example values — application code itself should have none. This doesn't apply to genuine
protocol/API constants that aren't environment-specific (e.g. `keycloak-auth`'s
`/protocol/openid-connect/certs` path, or the `"Bearer "` prefix on an `Authorization` header)
— those aren't configuration, they don't vary between environments, and making them
"configurable" would add a knob nobody should ever turn.

**No magic strings or numbers, anywhere.** A literal that names a protocol or semantic value —
an HTTP media type, a header name, a role string, a status code, and similar — belongs in a
small named constant or mapping next to the concern it belongs to, not inlined (and often
duplicated) at each call site. `metadata-point-client`'s `core/rdf-media-type.ts` is the
concrete example: an `RdfMediaType` object (`RdfMediaType.turtle`) used everywhere the app asks
the server to negotiate an RDF response, including from the Jest specs that assert on the same
`Accept` header — it's an external, stable protocol value (an IANA media type), not a business
rule a test exists to catch a typo in. This is distinct from the fallback-values rule above: it
applies to genuine protocol constants too, not just environment-specific ones, and applies
equally to Rust code, not just TypeScript.

**Lists are paged on the server, always.** Any endpoint that returns a list which can grow
(resources, schemas, versions, search results) takes `page` and `page_size`, orders by something
total (a sort key, then the id, so a page boundary never reshuffles), and answers with the page's
items plus the `total` across all pages; it never returns "everything that matches" and leaves the
client to slice it. This holds even when it makes a filter harder: if a filter needs data that
lives somewhere else (inside a stored RDF document, say), derive that data into a table beside the
rows, in the same transaction that saves them, so one query filters, orders, counts and pages —
never fetch matching ids from another store and carry them back, and never send the unfiltered list
to the browser to intersect (`metadata-point-server`'s `resource_field_values`). The client keeps `page`, `page_size`
and the sort in the URL and renders `@health-ri/ui`'s `Pagination`/`PageSize` from the response's
`total`; it holds one page at a time. A bounded list (the distinct resource types, a facet's top 50
values) is not a page and needs none. A choice among a set that can grow (which schema?) is never a
`<select>` of everything: it is a searchable picker over a paged endpoint (`mdp-schema-picker`, over
`GET /metadata-schemas?q=`), which shows a short page of matches and names what is already chosen
by id. No list is an exception any more; a new one that is not paged is a bug.

**Angular conventions** (enforced by `eslint.angular.config.mjs`, detailed further in the
`angular-keycloak-app` skill):

- Component HTML, SCSS, and TypeScript always live in their own `.html`/`.scss`/`.ts` files —
  never `template:`/`styles:` inline in `@Component` (`component-max-inline-declarations`).
- Components without children use self-closing tags: `<mdp-header />`, not
  `<mdp-header></mdp-header>` (`template/prefer-self-closing-tags`).
- Conditional/list rendering always uses the `@if`/`@for` block syntax, never the legacy
  `*ngIf`/`*ngFor` structural directives (`template/prefer-control-flow`).
- `standalone: true` is omitted, not written explicitly — it's been Angular's default since
  well before this workspace's pinned v22, and `@angular-eslint/prefer-standalone` only flags
  an explicit `standalone: false`, never the field's absence. `imports: [...]` lists only the
  specific symbols actually used — e.g. import `RouterOutlet`, not the whole `RouterModule`, if
  that's all a component needs.
- Each `apps/*-client` project uses its own short, domain-specific selector prefix instead of
  the generic Angular default `app` (e.g. `mdp` for `metadata-point-client`) — see the
  `angular-keycloak-app` skill for how a new app adopts one.
- Every environment-specific value is read through an injectable `ConfigService`, never by
  importing `environment` directly from application code — `app.config.ts` is the one other
  exception, since it wires providers before the injector exists and so can't use DI at all.
- Browser storage is reached through an injectable service, never the `localStorage` global:
  `po-box-client`'s `core/local-storage.service.ts` holds the guard for storage that is missing, full
  or blocked, and a feature's own storage class (`ConversationStorage`) names its keys and checks
  what it reads on top of it.
- Injectable services use the `@Service()` decorator (`@angular/core`, added in this
  workspace's pinned Angular 22), not `@Injectable({ providedIn: 'root' })` — bare `@Service()`
  is the direct, modern equivalent (tree-shakable, root-provided by default).
- Prefer signals over manually calling `.subscribe()` and writing the result into a
  `signal.set(...)`; for HTTP-loaded data specifically, prefer `rxResource`
  (`@angular/core/rxjs-interop`) over plain `toSignal` — it gives `.value()`, `.error()`, and
  `.isLoading()` for free instead of hand-rolled loading/error state.
- Keep components focused on presentation and interaction state. Business logic such as query
  construction, response parsing, filtering, validation, and orchestration of multiple data
  sources belongs in an injected `@Service()` and must have direct service unit tests; a component
  should call that service and expose its results to the template, not implement those rules in
  private functions or RxJS pipelines.
- Extract repeated UI (buttons, checkboxes, dividers, etc.) into small standalone components
  instead of duplicating markup — this one is a code-review convention, not lint-enforceable.
- Never use `window.alert()`/`confirm()`/`prompt()` (`no-alert`, core ESLint, denies all three)
  — surface errors via a toast, inline message, or error banner component instead.
- Label a `<select>` with a `<label for>` beside it, never a `<label>` wrapping it: a wrapping
  label's accessible name includes the text of every `<option>`, so a long option list (every
  schema's name) becomes part of the control's name and collides with other labels and test
  locators. Show a resource, schema or class by what it is called (see `metadata-point-client`'s
  `ResourceDisplayService`), never by its UUID, and give each page `mdp-breadcrumbs` rather than a
  hand-written back link.

## Commands

Install JS/TS deps with pnpm (the workspace's package manager — `npm`/`yarn` will not respect
`pnpm-workspace.yaml`):

```
pnpm install
```

All JS/TS and Rust projects are registered as Nx projects, so task running is uniform. Prefer
`nx` over calling `ng`/`cargo` directly — it gives caching and `affected` graph support:

```
pnpm nx build <project>              # e.g. metadata-point-client, metadata-point-server
pnpm nx serve <project>               # dev server (Angular) / cargo run (Rust)
pnpm nx test <project>
pnpm nx lint <project>                 # eslint (Angular) / cargo clippy -D warnings (Rust)
pnpm nx stylelint <project>            # SCSS: design-token rules (see the angular-keycloak-app skill)
pnpm nx storybook ui                   # @health-ri/ui component workbench on :4400 (build-storybook for static)
pnpm nx run-many -t build,test,lint    # all projects
pnpm nx affected -t build,test,lint    # only what changed vs. main
pnpm nx show projects                  # list all projects
```

For the Rust side specifically, the underlying commands are plain Cargo, workspace-wide:

```
cargo build --workspace
cargo test -p <crate>                  # e.g. metadata-point-server, keycloak-auth
cargo clippy --workspace --all-targets -- -D warnings
cargo fmt --all
cargo deny check                       # RustSec advisories + license allowlist + banned deps
```

Local infrastructure (Postgres with a database+user per server, Keycloak with the `healthri`
realm auto-imported — two clients and a `testuser`/`testuser` login already seeded):

```
docker compose up -d
docker compose down            # add -v to also drop the postgres volume
```

Each Rust server needs its own `.env` (copy from `.env.example` in that app's directory) before
`nx serve`/`cargo run` — `sqlx::migrate!` runs automatically against `DATABASE_URL` on startup,
there is no separate migration step in dev.

E2E tests (Playwright, against the real stack — see the `e2e-playwright-testing` skill):

```
pnpm exec playwright install --with-deps chromium   # one-time local setup
docker compose up -d                                  # only prerequisite; Playwright starts the rest
pnpm nx e2e metadata-point-client                    # or: federated-catalog-client
pnpm nx e2e-visual metadata-point-client             # screenshot regression; only inside the pinned Playwright image
```

A Playwright MCP server is also configured (`.mcp.json`) so an agent that supports MCP can
interactively drive a real browser against the running apps — see that same skill.
`.claude/agents/persona-*` are subagents that each review an app as one kind of user. Six review the
Metadata Point (data steward, research data manager, data user, schema curator, integrator, and a
UI/UX designer who walks its user journeys; `docs/development/persona-reviews.md`), and two review PO Box as a
new and an experienced Product Owner (`persona-po-box-*`, against the mocks or the real model;
`docs/development/persona-reviews-po-box.md`). Each doc says how to run them and what they report.

## Architecture notes

**Nx + Cargo integration is hand-wired, not a plugin.** There is no official Nx plugin for
Cargo, so every Rust project's `project.json` uses the `nx:run-commands` executor to shell out
to `cargo <cmd> -p <crate-name>` — this is why `pnpm nx build metadata-point-server` looks
like an Angular target but runs Cargo underneath. `implicitDependencies` on each server points
at `keycloak-auth` so `nx affected` reruns dependent servers when the shared crate changes;
Nx cannot infer this automatically the way it does for JS/TS import graphs.

**The workspace's root `tsconfig.json`/`tsconfig.base.json` intentionally do NOT use Nx's
"TS solution" project-references setup** (no root `tsconfig.json`, no `composite: true`). Nx's
`create-nx-workspace` defaults to that setup for pure-TS/JS workspaces, but `@nx/angular`
generators refuse to run against it (Angular's build tooling doesn't support TS project
references — see https://github.com/angular/angular/issues/37276). Don't reintroduce a root
`tsconfig.json` or flip on `composite` in `tsconfig.base.json`.

**Auth flow**: Angular apps use `keycloak-angular`'s functional API (`provideKeycloak` +
`includeBearerTokenInterceptor`) to attach a bearer token only to requests aimed at their own
paired API (scoped via `INCLUDE_BEARER_TOKEN_INTERCEPTOR_CONFIG`'s `urlPattern`), never
broadly. Rust servers validate that token via `crates/keycloak-auth`, which fetches and caches
the realm's JWKS and exposes an axum middleware + a `Claims` extractor — see that crate's
`lib.rs` for the whole implementation, it's small. Its `optional_auth_middleware` serves routes
where signing in is optional: `metadata-point-server` publishes its records and schemas to anyone
(its open router; see the `rust-axum-sqlx-service` skill's "Three kinds of route"), and the client
needs no login to read them. Keycloak clients are public + PKCE (no
client secret in the Angular apps), configured per-app in
`tools/docker/keycloak/healthri-realm.json`, which also carries the `oidc-audience-mapper`
each client needs so its tokens' `aud` claim matches what the paired server expects.

**Authorization is generic RBAC, never a named role baked into the identity type.**
`crates/auth-core`'s `Principal` carries only `roles: HashSet<String>` and a generic
`has_role(&str) -> bool` — it has no `is_admin()`-style method, deliberately: a role name is
business policy specific to whatever it protects, not part of the identity-provider-agnostic
contract every service shares (see that crate's module doc). Each service defines its own role
name constants next to the resource/feature they gate — e.g. `metadata-point-server`'s
`resources.rs` and `federated-catalog-server`'s `sources.rs` each declare their own private
`const ROLE_ADMIN: &str = "admin"` rather than sharing one, since the two services could
diverge on role names later — and composes them in a resource-local authorization function
(`resources::authorize_edit`, `sources::require_admin`), following the same "policy lives next
to the resource" split `auth-core`'s doc comment already argues for. Schema changes are the
second example: `metadata-point-server`'s `schema_policy.rs` gates creating a schema, editing or discarding a draft and releasing a version on the `schema-curator`
role (or `admin`), and the client's `schema-permissions.ts` and `schemaCuratorGuard` only decide
what is *shown*; reading stays open to anyone, signed in or not, and a schema records who created it
and who released each version (`created_by`, `released_by`, shown only to someone signed in). A realm change in
`tools/docker/keycloak/healthri-realm.json` reaches a running Keycloak with `docker compose up -d
--force-recreate keycloak` (it keeps no data of its own, so nothing is lost). Adding a new role is
entirely local: add the realm role in `tools/docker/keycloak/healthri-realm.json`, define a
constant next to what it protects, and compose it into that resource's own authorization
function — never add a role-specific method to `Principal`. The Angular client mirrors this:
`Me.roles: string[]` (from `GET /me`) is checked directly at the point of use with a role-name
constant defined next to that UI feature, not a hardcoded `isAdmin` field on `Me` or a service.
If the number of roles/resources grows enough that spelling out raw role names at each call
site gets unwieldy, the next step is a `Permission` layer between role names and authorization
checks — not a bigger `Principal`.

**Ports** (local dev): Keycloak `8080`, Postgres `5432`, `metadata-point-client` `4200`,
`metadata-point-server` `8081`, `federated-catalog-client` `4201`, `federated-catalog-server` `8082`,
`data-request-client` `4202`, `data-request-server` `8083`, `dataverse-mock` `8084`, `portal-client` `4203`,
`portal-server` `8085`, `ncp-sync-server` `8086` (only `/health`), `ckan-mock` `8087`, `ncp-dispatcher-mock` `8088`, `piveau-mock` `8089`, `po-box-client` `4204`, `po-box-server` `8094`, `jira-mock` `8095`, `anthropic-mock` `8096`, `github-mock` `8097`, the docs site (`nx serve docs`) `8090`. The federated catalog's e2e
suite additionally uses `8091` and `8092` (two extra Metadata Points) and `8093` (a nested catalog).

<!-- --8<-- [end:conventions] -->
