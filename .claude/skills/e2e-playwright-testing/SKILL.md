---
name: e2e-playwright-testing
description: How e2e tests are set up for the Angular client apps in this repo (Playwright, Nx-integrated, real Keycloak login), and how to interactively drive a running app as Claude via the Playwright MCP server. Use when adding e2e coverage to a client app or when asked to test the UI live.
---

# E2E testing in this monorepo

Every `apps/<name>-client` has Playwright wired in directly (not a separate `<name>-client-e2e`
Nx project — `@nx/playwright/plugin` infers an `e2e` target from the presence of
`playwright.config.mts` in the app's own root, which is the current Nx convention). Tests live
under that app's `e2e/` directory, separate from the Jest unit specs under `src/`.

## Prerequisites

E2E tests exercise the real stack, not mocks — no test doubles for Postgres, Keycloak, or the
paired Rust API:

```
docker compose up -d          # Postgres + Keycloak (only thing you start manually)
pnpm nx e2e <name>-client      # Playwright starts the Rust API and the Angular dev server itself
```

`playwright.config.mts`'s `webServer` array starts the paired Rust server (with the same env
vars as `.env.example`, supplied inline in the config rather than requiring a `.env` file — see
CLAUDE.md's "no hardcoded defaults" rule; this is the test harness's own config, playing the
same role `.env.example` plays for a human) and the Angular dev server, both with
`reuseExistingServer: true` so it's fast to iterate if you already have them running manually.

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
   from `fair-data-point-client/playwright.config.mts`).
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
