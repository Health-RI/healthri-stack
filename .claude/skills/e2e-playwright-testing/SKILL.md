---
name: e2e-playwright-testing
description: How e2e tests are set up for the Angular client apps in this repo (Playwright, Nx-integrated, real Keycloak login), and how to interactively drive a running app as Claude via the Playwright MCP server. E2E coverage ships with every new route/page/user-visible flow as a standard part of that change, not only when explicitly asked - use this skill whenever building one, and also when asked to test the UI live.
---

# E2E testing in this monorepo

Every `apps/<name>-client` has Playwright wired in directly (not a separate `<name>-client-e2e`
Nx project — `@nx/playwright/plugin` infers an `e2e` target from the presence of
`playwright.config.mts` in the app's own root, which is the current Nx convention). Tests live
under that app's `e2e/` directory, separate from the Jest unit specs under `src/`.

**This is inherent to shipping a feature, not a follow-up task someone has to separately ask
for** (see AGENTS.md's "E2E coverage ships with the feature" note) — a change that adds a new
route, page, or user-visible flow isn't done until there's a spec here exercising it, same as
it isn't done without unit tests. Two real bugs (`rdf_negotiation`'s and
`metadata-point-server`'s `sparql.rs`'s content-negotiation, both about a browser's default
`Accept` header behaving differently from anything a unit test or `curl` sends) only ever
surfaced in a real Playwright browser session — that's not a coincidence, it's the reason this
matters more here than "more tests are generally good."

**Arranging fixture data when there's no UI to create it through yet.** A read-only page (a
list, a detail view) often ships before the UI that would create its own data. Don't skip
coverage for that reason, and don't rely on incidentally-present data from `seed-data` or
another test either — arrange the fixture directly against the real API instead, the same way
`metadata-point-client/e2e/support/api-client.ts` does: fetch a token via the password grant
(same flow as this doc's own "Local Keycloak" note below), then `POST` whatever the test needs
directly. Give arranged data a value unique to that test run (e.g. a label or subject IRI
suffixed with `Date.now()`) and assert by searching for it specifically — never assume a list
is otherwise empty, since other tests' and `seed-data`'s fixtures persist in the same database
across runs. Verify this holds by running the suite twice in a row before considering the spec
done; a test that only passes against a freshly-emptied database will fail intermittently in
practice.

## Waiting, and what runs where

`eslint-plugin-playwright` bans `waitForLoadState('networkidle')` (it is flaky by design): wait for
something the page shows (`await expect(locator).toBeVisible()`), or `expect.poll(...)` a condition.
To check images, scroll to the bottom first (lazy images load near the viewport) and poll until
`image.complete`; see `apps/portal-client/e2e/support/images.ts`. A client whose startup waits for
keycloak-js's `check-sso` can navigate during the first moments (the check falls back to a redirect
when third-party cookies are unavailable), so wait for the app's own content before calling
`page.evaluate`. `pnpm nx e2e` needs Node 24, as the workspace requires: on older Node the Nx
Playwright preset fails to load for every app.

A spec that visits every page the server has (`portal-client/e2e/all-pages.spec.ts`, one test per
content file, read from the content directory) catches rendering, asset and overflow regressions that
hand-picked flows miss; it is cheap enough to keep in the suite.

## Prerequisites

E2E tests exercise the real stack, not mocks — no test doubles for Postgres, Keycloak, or the
paired Rust API:

```
docker compose up -d          # Postgres + Keycloak (only thing you start manually)
pnpm nx e2e <name>-client      # Playwright starts the Rust API and the Angular dev server itself
```

Run it on Node 24, the version CI uses. On Node 22 Playwright can't even load
`playwright.config.mts`: Nx's native-module loader, pulled in by `@nx/playwright`'s preset, runs
`delete require.cache[...]` where `require.cache` is undefined, and fails with `TypeError: Cannot
convert undefined or null to object` before a single test starts.

`playwright.config.mts`'s `webServer` array starts the paired Rust server (with the same env
vars as `.env.example`, supplied inline in the config rather than requiring a `.env` file — see
CLAUDE.md's "no hardcoded defaults" rule; this is the test harness's own config, playing the
same role `.env.example` plays for a human) and the Angular dev server, both with
`reuseExistingServer: true` so it's fast to iterate if you already have them running manually.

**Multi-instance topologies.** `federated-catalog-client` tests federation, which needs several
servers at once. Its `playwright.config.mts` starts the same Rust binaries several times with
different env (`PORT`, `DATABASE_URL`, `PUBLIC_BASE_URL`, and `TRIPLE_STORE_DIR`, `SPARQL_TIMEOUT_SECONDS`, `SPARQL_MAX_RESULTS` and the `METADATA_POINT_TITLE`/`METADATA_POINT_DESCRIPTION`/`METADATA_POINT_PUBLISHER` self-description for Metadata Points) and
documents the topology in a comment at the top. Each extra instance needs its own database, added to
`tools/docker/postgres-init/01-create-databases.sql`; Postgres only runs that on a fresh volume, so
an existing local one needs `docker compose down -v` once. `e2e/support/federation-api.ts` has the
fixture helpers (publish a dataset on a Metadata Point, register or remove a source, run a search), and
`e2e/support/topology.ts` arranges the whole federation (two Metadata Points with a dataset each, the parent
connected to one and to a nested catalog) for any spec that needs it. Specs
remove the sources they register in `afterAll`, so a dev catalog isn't left pointing at e2e-only
instances. The config sets `workers: 1` because every spec file shares the parent catalog's
database: a source one file adds would otherwise show up in another's search results. A page for
admins uses a second saved session: `auth.setup.ts` logs in `adminuser` too, and the spec opts in
with `test.use({ storageState: adminAuthFile })` (paths in `e2e/support/auth-files.ts`, not
exported from the setup file, since Playwright refuses a spec that imports a file declaring tests).

## Auth: log in once, reuse the session

`e2e/auth.setup.ts` drives the _real_ Keycloak login redirect once (`#username`/`#password`/
`#kc-login` are Keycloak's actual form field ids — verified against the running instance, don't
assume a newer Keycloak version kept them without checking) using the seeded `testuser`/
`testuser`, then saves `page.context().storageState({ path: './e2e/.auth/user.json' })`.
`playwright.config.mts` declares a `setup` project running that file and a `chromium` project
that `dependencies: ['setup']` and loads with that `storageState`. This works because Playwright's
storage state captures cookies for _every_ origin visited during setup, including Keycloak's own
SSO session cookie — so a fresh page load's silent `check-sso` (see the `angular-keycloak-app`
skill) re-authenticates from that session without hitting the login form again. `e2e/.auth/` is
gitignored (it's live session state, not a fixture).

Copy this pattern (`auth.setup.ts` + the two-project config) verbatim for a new client app
rather than re-deriving it — the only things that change are the client ID and the paired API's
port.

## Adding an e2e project to a new client app

```
pnpm nx g @nx/playwright:configuration --project=<name>-client --linter=eslint --no-interactive
```

Then, since the generator can only wire up one `webServer` command automatically:

1. Edit `playwright.config.mts`: fix `baseURL`/the Angular `webServer` entry's `url` to the
   app's actual dev-server port (the generator defaults to `3000`, which is never right in this
   repo), and add a second `webServer` array entry for the paired Rust API (copy the pattern
   from `metadata-point-client/playwright.config.mts`).
2. Copy `auth.setup.ts` and `app.spec.ts` from an existing client app's `e2e/` directory,
   adjusting the client ID.
3. Fix the generated `eslint.config.mjs`: the generator adds
   `playwright.configs['flat/recommended']` with no `files` restriction, which wrongly applies
   Playwright's rules (e.g. `no-standalone-expect`) to the Jest unit specs under `src/` too.
   Scope it: `{ ...playwright.configs['flat/recommended'], files: ['e2e/**/*.ts'] }`.
4. Add `testPathIgnorePatterns: ['/node_modules/', '<rootDir>/e2e/']` to `jest.config.cts` — Jest's
   default test matching otherwise also picks up the new `e2e/*.spec.ts` files and crashes trying
   to load `@playwright/test` in a Jest environment.

## Interactive testing, as Claude

A Playwright MCP server (`@playwright/mcp`) is configured at the project level (`.mcp.json`,
committed) — a fresh Claude Code session on this repo gets browser tools (navigate, click, type,
snapshot, screenshot) to drive a _real_ browser against whatever's currently running. This is
for live exploration/debugging during development, distinct from the checked-in test suite
above (MCP servers only load at session start, so this doesn't apply mid-session if it was just
added).

To use it: bring up `docker compose up -d` plus `pnpm nx serve <name>-server` and
`pnpm nx serve <name>-client` yourself first (the MCP server doesn't know about this repo's
`webServer` config — that's Playwright-the-test-runner's job, not Playwright-the-MCP-server's),
then navigate to `http://localhost:4200` (or `4201`) and interact with the page directly. Useful
for confirming a UI change actually renders/behaves as intended before or instead of writing a
full test for it.

**Use it sparingly — each snapshot/screenshot round-trip is expensive in tokens.** Reach for it
only when there's no cheaper way to answer the question at hand (a genuine "does this render
correctly in a real browser" check, or reproducing a bug that only shows up there). Don't use it
to re-verify something a unit test, a type check, or reading the code already confirms, and
don't wander around the UI exploring — navigate directly to the one page/state that matters,
take the minimum number of snapshots needed to confirm the behavior, and close the session
instead of leaving it open "just in case" for a follow-up check.

**Keep `@playwright/mcp` on the same Playwright build as `@playwright/test`.** The `.mcp.json`
pin (`@playwright/mcp@0.0.80`) and `package.json`'s `@playwright/test` (1.63.0) must download the
same Chromium, or the MCP server and the test runner each want a different browser. MCP releases
don't track stable Playwright versions one-to-one, so compare the Chromium revision rather than
the version string: `@playwright/mcp@<version>`'s `dependencies.playwright` (`npm view`) names a
`playwright-core` whose `browsers.json` must list the same `chromium` revision as the installed
`@playwright/test`'s. Bump both together.

**In a cloud or root container**, Chromium refuses to start with its sandbox on ("Running as root
without --no-sandbox is not supported"). Set `PLAYWRIGHT_MCP_CONFIG=playwright-mcp.cloud.json` in
that environment (for a Claude Code cloud session: the environment's variables), and start a new
session: `.mcp.json` passes `--config ${PLAYWRIGHT_MCP_CONFIG:-playwright-mcp.config.json}`, so the
variable picks the committed cloud config, which turns the sandbox off, and everyone else keeps
the default with the sandbox on. The variable has to go through `.mcp.json` like this: the MCP
server reads its own `PLAYWRIGHT_MCP_CONFIG` only when no `--config` is passed. If the container
also can't find its browser, add `PLAYWRIGHT_MCP_EXECUTABLE_PATH=<preinstalled chromium>`. Its output (`/.playwright-mcp`) is gitignored; screenshots and
snapshots never get committed. When checking a control's focus state, wait ~0.2s after focusing:
`.btn` transitions its background.

For a visual change, check it at 1280×900 in both palettes (`colorScheme: 'dark'`, or set
`document.documentElement.dataset.theme = 'dark'`), and read computed values with
`getComputedStyle(...)` instead of eyeballing a font size, token or contrast pair.

## Screenshot regression suite

`apps/metadata-point-client/visual/` holds full-page screenshot tests of key signed-in pages
(schemas, resources, search) in both palettes, against committed baselines in
`visual/__screenshots__/` (`<page>-<light|dark>.png`). Its own config,
`playwright.visual.config.mts`, is separate from the e2e config and never picked up by `nx e2e`.
Run it with `pnpm nx e2e-visual metadata-point-client`, **only inside the pinned Playwright
image**: baselines are only comparable from the exact same browser build and fonts, so running it
on a laptop or bare runner produces font-rendering diffs, not real ones.

It needs nothing but the Angular dev server. `visual/support/fake-backend.ts` answers everything
else with `page.route`:

- **Keycloak.** keycloak-js 26 keeps no session in storage, so there's nothing to seed; the fake
  plays the realm instead. It answers the 3rd-party-cookie check `unsupported` (which turns off
  both of keycloak-js's iframes), redirects the `prompt=none` auth request straight back with a
  `code`, and returns unsigned JWTs from the token endpoint with fixed `iat`/`exp` and the `nonce`
  the auth request sent (keycloak-js checks it; it never checks signatures).
- **The API** (`:8081`): fixed fixture JSON per `GET` path. Any request it doesn't recognize is
  recorded and fails the test, so a page can't silently render an error state into a baseline.
- **Google Fonts** is blocked, so baselines use the theme's fallback font stack and the suite is
  fully hermetic.

The config also pins `timezoneId: 'UTC'` and `locale: 'en-US'` (dates go through Angular's date
pipe), and each test moves the mouse away and waits for images before its screenshot. Adding a
page: give its `GET` endpoints fixtures in the fake, add it to `PAGES` in `visual/pages.spec.ts`,
and generate its baselines.

A deliberate visual change regenerates its baselines **in that image**, committed with the change
so the PR diff shows before and after. From the workspace root, with the dev server already
running on the host (`pnpm nx serve metadata-point-client`; `--network host` lets the container
reach it):

```sh
docker run --rm --network host -v "$PWD:/work" -w /work \
  mcr.microsoft.com/playwright:v1.63.0-noble@sha256:eff16c30e6f3f4af0a03fa4b706120d5e9b0891c344a27d64559aff5900a4a27 \
  node node_modules/@playwright/test/cli.js test \
  --config apps/metadata-point-client/playwright.visual.config.mts --update-snapshots
```

Look at every changed baseline before committing: an unexpected change on a page the PR didn't
touch is exactly what the suite exists to catch. When bumping `@playwright/test`, bump the image
tag and digest here (and wherever CI runs the suite) to match, then regenerate every baseline
once.
