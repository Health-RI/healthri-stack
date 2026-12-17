# PO Box container images

PO Box ships as two images, one per project, built the same way as the Metadata Point's (see
`docs/metadata-point-containers.md`): from the repository root, nothing environment-specific
inside, base images pinned by tag and digest, an allow-list build context in
`Dockerfile.dockerignore` next to each Dockerfile, and `docker-build`, `docker-tag` and
`docker-push` Nx targets that `.github/workflows/images.yml` runs when a push changes what an image
is built from (see `docs/deployment.md`).

```bash
pnpm nx docker-build po-box-server
pnpm nx docker-build po-box-client
```

## po-box-server

- **Build:** `rust:1.98.0-slim-trixie`, the compiler of `rust-toolchain.toml` (bump both together),
  `cargo build --release --locked`.
- **Runtime:** `gcr.io/distroless/cc-debian13:nonroot`, no shell, user 65532, port 8094 (`PORT`).
  It has the CA certificates the calls to Atlassian and Anthropic need.
- **Configuration:** the variables of `apps/po-box-server/.env.example`, all required and none with
  a default. The secrets are `ANTHROPIC_API_KEY` and `ATLASSIAN_CLIENT_SECRET`; keep them in the
  orchestrator's secret store, never in the image or a file in the repository.
- **Database:** the products and projects are kept in Postgres: a database and a user of their own
  on the server the other apps use, and `DATABASE_URL` (`postgres://user:password@host:5432/name`; it
  carries the password, so it belongs in the orchestrator's secret store with the other secrets, and
  the connection needs TLS if the server asks for it, for example Azure's `sslmode=require`). The user
  owns its database: the server brings the schema up to date when it starts, so it needs to create
  and alter tables there. The server refuses to start when it cannot connect.
- **Products:** none ship in the image and none are read from a file. A new database holds no
  products, and the server starts anyway: there is then nothing to write tickets for. Someone who
  holds the role `product-editor` adds them in PO Box (see Editing below). To fill a development or
  test environment from a file instead, `tools/po-box-seed` adds them through the API.
- **Editing:** people who hold the role `product-editor` change the products and projects in PO Box,
  and the server stores each change, and a record of who made it, in the database in one
  transaction. Who holds the role is a row in `role_grants`, not a setting: give someone the role with
  `INSERT INTO role_grants (account_id, role) VALUES ('<Atlassian account id>', 'product-editor')`
  and take it away with a `DELETE`; it applies at their next request. The first time the server
  starts, `INITIAL_PRODUCT_EDITORS` (Atlassian account ids, comma separated; optional) gives the role
  to those people, but only when nobody holds it yet, and only once: the first start that finds the
  role given or held is recorded (`role_bootstraps`), and no later start applies the setting again.
  If every holder is removed afterwards (an incident, an offboarding) a restart does not give the
  role back; an operator inserts a `role_grants` row to restore access.
  A new environment has no products and no editor, so set it for the first start (or insert the
  row above): otherwise nobody can add the first product.
  The roles are read from the database on every request, so Postgres is needed while the server
  runs and not only when it starts: while it is down, chat and ticket creation stop too. `ALLOWED_GITHUB_ORGS` (comma separated; the image sets
  `Health-RI,FairDataTeam,GenomicDataInfrastructure`) lists the only GitHub organisations a
  repository may belong to; stored entries naming another one stop the server at start-up and so
  does a change. Changes are applied one at a time, by a lock in the process and a table lock in the
  database; the list in use is the process's own copy of the table, one more reason for **exactly
  one replica** (below). The record of changes is the table `catalog_changes` (who, when, what, and
  the names of the inputs that changed, never their content). It is kept 24 months: the server
  removes older rows when it starts and then once a day (`retention`), nothing to set up. There is
  no `.bak` copy: to
  undo a change, make it again in PO Box, or restore the database to a point in time. A row edited
  in the database by hand is not seen until the server is restarted. The table `created_tickets`
  logs each ticket made in Jira (account id, time, product, Jira key, token counts, never the
  ticket's text, nor the person's name) and remembers the idempotency keys; it is kept 24 months
  the same way, by the same job.
- **Difficulty matrix:** `difficulty-matrix.json` is committed and ships in the image at
  `/etc/po-box/difficulty-matrix.json`. Set `DIFFICULTY_MATRIX_FILE=/etc/po-box/difficulty-matrix.json`,
  or mount another file and point at that; the server refuses to start on an empty matrix or one
  with a duplicate or zero value. `JIRA_STORY_POINTS_FIELD` is the id of the Jira site's
  story-points field (`customfield_` and digits) and has to be on the project's create screen.
- **Product context:** the server asks GitHub which commit a product's repository is at when someone
  opens a chat for it, once a day per product (`PRODUCT_CONTEXT_CHECK_SECS`; again after a failure or a GitHub rate
  limit, but no sooner than five minutes, or than GitHub asked), and only when that is not the commit
  its text was built from, with the same inputs, does it download the source
  (`GITHUB_API_BASE_URL` for the commit check, `GITHUB_ARCHIVE_BASE_URL` for the `.tar.gz`; the
  server requires both, and the image already sets them to `https://api.github.com` and
  `https://codeload.github.com`, with the check interval at 86,400 seconds, so a deployment sets
  none) and build the text. Nothing is fetched at start or on a timer. The text, for the README and
  changelog and for the outline of the source where the product asks for one, is built in the
  container with the Node and the pinned Repomix the image carries (`NODE_BIN=/usr/local/bin/node`,
  `REPOMIX_ENTRY=/opt/repomix/node_modules/repomix/bin/repomix.cjs`, set by the image; the Repomix
  install comes from `apps/po-box-server/repomix/pnpm-lock.yaml`). The result goes to
  `PRODUCT_CONTEXT_DIR`, two files per product (`<product>.md` and `<product>.build.json`, which records the commit
  and the other inputs it was built from). The image sets that to `/var/lib/po-box/context`, owned by the unprivileged user,
  so there is nothing to configure. The server reads the files back at start. But the folder is on the
  container's own disk, which a restart, a new revision or a new image replaces with an empty one, so
  **mount a volume at that path** if the text should survive one: without it the first chat after
  a restart builds the text again (a few seconds, during which the client says "Building context"),
  and a GitHub outage at that moment means no product text until a later chat succeeds. Building
  needs scratch space (the archive and its unpacked source, removed when the build ends) in the
  container's temporary folder, and about 1 GB of memory headroom for Node (its JavaScript heap is limited to 768 MB; the limit is not on
  the process's total memory, so the headroom matters).
- **State:** the products live in Postgres (above) and the product context on its volume; the
  sessions and tokens are not stored anywhere. The server keeps its sessions and each person's Atlassian tokens **in
  memory**, so it must run as **exactly one instance** (minimum and maximum replicas both 1). A restart or a new revision signs everyone out; they sign in again with one
  click and their drafts, which live in the browser, are untouched. More than one instance would
  send a person to one that has never heard of their session.
- **Probes:** `GET /health` (the image has no shell, so there is no `HEALTHCHECK`; probe from the
  orchestrator).

```bash
docker run --rm -p 8094:8094 --env-file apps/po-box-server/.env \
  -e DIFFICULTY_MATRIX_FILE=/etc/po-box/difficulty-matrix.json po-box-server
```

Inside a container `localhost` is the container itself, so the Atlassian and Anthropic base URLs
in `.env` (the mocks on `localhost`) only work when they point at an address the container can
reach. The `.env.example` values for `NODE_BIN`, `REPOMIX_ENTRY`, `PRODUCT_CONTEXT_DIR` and the two
GitHub addresses are for local development and would override the ones the image sets (a node on
`PATH` and a path in the workspace do not exist in the image, so the server would refuse to start):
leave those out of a file used with `--env-file`.

## po-box-client

- **Build:** `node:24-trixie-slim`, `pnpm install --frozen-lockfile`, `nx build` (production).
- **Runtime:** `nginxinc/nginx-unprivileged` (1.31), user `nginx`, port 8080, one config file,
  `docker/nginx.conf`: unknown paths fall back to `index.html` (the app's routes), hashed scripts
  and styles are cached for good, everything else is not, plus three security headers (the page is
  never framed).
- **Configuration:** the image holds no settings. The app fetches `config.json` before it starts and
  refuses to start if it is missing or incomplete. The deployer supplies the file at
  `/usr/share/nginx/html/config.json`; the image deliberately ships none, so a deployment that
  forgets it gets a 404 for it, not a client talking to `localhost`.

  ```json
  { "apiBaseUrl": "https://api.po-box.example.org" }
  ```

  `apiBaseUrl` is the server's origin without a trailing slash and without `/api`. The code is
  `src/app/core/runtime-config.ts`.

```bash
docker run --rm -p 4204:8080 \
  -v ./config.json:/usr/share/nginx/html/config.json:ro po-box-client
```

Development needs no file of its own: `public/config.json` holds localhost values, and `nx serve`
and the e2e suite use it. It is removed from the image at build time. Unit tests get their settings
from `src/testing/test-config.ts`.

## What has to line up when deploying

PO Box signs people in with Atlassian and the server hands the browser a session cookie, which
constrains the addresses:

- **Same site.** The client and the server must share a registrable domain (for example
  `po-box.test.example.org` and `po-box-api.test.example.org`); ports and subdomains may differ.
  The cookie is `SameSite=Lax`, so on different sites the browser would not send it.
- **https.** Over https the cookies are marked `Secure`; that follows from
  `ATLASSIAN_REDIRECT_URI` starting with `https://`.
- **`PO_BOX_CLIENT_URL`** is the client's exact origin (scheme, host and port, no path). It is where
  the browser is sent back to after signing in and the only origin the server's CORS allows.
- **`ATLASSIAN_REDIRECT_URI`** is the server's callback, `https://<server origin>/oauth/atlassian/callback`,
  and must be **added** to the callback URLs of the Atlassian app (the local
  `http://localhost:8094/...` one can stay for development).
- **`apiBaseUrl`** in the client's `config.json` is the server's origin.

## Deploying

Rolled out to the test environment like every other app (`docs/deployment.md`): add two entries to the `DEPLOYMENTS` variable of the `test` environment,

```json
{
  "project": "po-box-server",
  "container_app": "<container app name>",
  "url": "https://<server origin>",
  "probe_path": "/health"
},
{
  "project": "po-box-client",
  "container_app": "<container app name>",
  "url": "https://<client origin>",
  "probe_path": "/config.json"
}
```

The workflow only changes the image; the Container Apps keep their own settings (the variables and
secrets above, the replica count, and the client's `config.json`).
