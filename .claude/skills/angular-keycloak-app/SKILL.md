---
name: angular-keycloak-app
description: Conventions for Angular client apps in this Nx monorepo, including how they authenticate against Keycloak. Use when adding, scaffolding, or modifying an Angular app under apps/*-client, or when wiring a new app to Keycloak.
---

# Angular client apps in this monorepo

Each full-stack product in this repo is a pair: `apps/<name>-client` (Angular) talking
to `apps/<name>-server` (Rust). This skill covers the Angular half.

## Scaffolding a new client app

Use the Nx generator, not `ng new` or hand-written files:

```
pnpm nx g @nx/angular:app apps/<name>-client --standalone=true --routing=true \
  --style=scss --e2eTestRunner=none --unitTestRunner=jest --linter=eslint \
  --bundler=esbuild --ssr=false --no-interactive
```

After generating, copy the Keycloak wiring from an existing client app
(`apps/fair-data-point-client` or `apps/catalog-client`) rather than reinventing it:

- `src/environments/environment.ts` + `environment.development.ts` — set `keycloak.clientId`
  to the new app's Keycloak client ID and `apiBaseUrl` to its paired Rust server's URL.
- `public/silent-check-sso.html` — copy verbatim.
- `src/app/app.config.ts` — copy the `provideKeycloak`/`includeBearerTokenInterceptor` block.
- In `project.json`, add a `fileReplacements` entry under `build.configurations.development`
  swapping in `environment.development.ts`, and if serving alongside other client apps
  locally, set a unique `serve.options.port` (4200 and 4201 are already taken).
- Register the new client in `tools/docker/keycloak/healthri-realm.json`: a `clients` entry
  with a matching `clientId`, `redirectUris` for its dev port, and an `oidc-audience-mapper`
  protocol mapper so its access tokens carry the right `aud` claim (Keycloak does not include
  a client's own ID in `aud` by default).

## Auth model

- `keycloak-angular`'s functional API is used throughout (`provideKeycloak`,
  `includeBearerTokenInterceptor`, `createInterceptorCondition`) — not the legacy
  `KeycloakAngularModule`/`KeycloakService` class API.
- The Bearer-token interceptor only attaches tokens to requests matching the
  `INCLUDE_BEARER_TOKEN_INTERCEPTOR_CONFIG` `urlPattern` (scoped to `environment.apiBaseUrl`).
  Never widen this to match all outgoing requests — it would leak the access token to any
  third-party API a component calls.
- Components read auth state by injecting the `Keycloak` class from `keycloak-js` directly
  (`inject(Keycloak)`), not through a wrapper service — `keycloak-angular` registers the
  live instance as `Keycloak` in Angular's DI.
- To protect a route, use `createAuthGuard` from `keycloak-angular` rather than a hand-rolled
  `CanActivate`.

## Testing gotcha

`keycloak-js` ships ESM-only (`"type": "module"`, no CJS build). Jest's default
`transformIgnorePatterns` skips `node_modules`, which breaks on its `export default class`.
Every client app's `jest.config.cts` carries:

```
transformIgnorePatterns: ['node_modules/(?!.*\\.mjs$|.*keycloak-js)'],
```

Keep this when regenerating or hand-editing a client app's Jest config. Specs that render
`App` (or anything injecting `Keycloak`) must also provide a `Keycloak` value in the testing
module, e.g. `{ provide: Keycloak, useValue: { authenticated: false } }` — the real class has
a constructor that talks to the network.

## Local Keycloak, for testing without a browser

```
curl -X POST http://localhost:8080/realms/healthri/protocol/openid-connect/token \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "grant_type=password&client_id=<client-id>&username=testuser&password=testuser"
```

`testuser`/`testuser` is seeded by `tools/docker/keycloak/healthri-realm.json` on
`docker compose up`. Use the returned `access_token` as a Bearer token against the paired
Rust server to test the full auth flow end-to-end.
