# PO Box container images

PO Box ships as two images, one per project, built the same way as the FAIR Data Point's (see
`docs/fair-data-point-containers.md`): from the repository root, nothing environment-specific
inside, base images pinned by tag and digest, an allow-list build context in
`Dockerfile.dockerignore` next to each Dockerfile, and `docker-build`, `docker-tag` and
`docker-push` Nx targets that `.github/workflows/images.yml` runs for whatever a push affects.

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
- **Products:** `products.json` is committed and ships in the image at
  `/etc/po-box/products.json`. Set `PRODUCTS_FILE=/etc/po-box/products.json`, or mount another file
  and point at that.
- **Product context:** the server fetches each product's README and changelog, and a map of its
  source code where the product asks for one, from GitHub at start and then daily
  (`GITHUB_RAW_BASE_URL` for file text, `GITHUB_API_BASE_URL` for the list of files,
  `PRODUCT_CONTEXT_REFRESH_SECS`; the server requires both addresses, and the image already sets
  them to `https://raw.githubusercontent.com` and `https://api.github.com`, so a deployment sets
  neither) and writes them to
  `PRODUCT_CONTEXT_DIR`, one file per product. The image sets that to `/var/lib/po-box/context`,
  owned by the unprivileged user, so there is nothing to configure. It is not `/tmp`, and the text
  is not lost for living in memory: the server reads the files back at start. But the folder is on
  the container's own disk, which a restart, a new revision or a new image replaces with an empty
  one, so **mount a volume at that path** if the text should survive one (steps for Azure Container
  Apps below). Without it the server fetches again at start, and a GitHub outage or rate limit at
  that moment means no product text until the next fetch succeeds.
- **State:** the sessions and tokens are not on disk. The server keeps its sessions and each person's Atlassian tokens **in
  memory**, so it must run as **exactly one instance** (in Azure Container Apps: minimum and maximum
  replicas both 1). A restart or a new revision signs everyone out; they sign in again with one
  click and their drafts, which live in the browser, are untouched. More than one instance would
  send a person to one that has never heard of their session.
- **Probes:** `GET /health` (the image has no shell, so there is no `HEALTHCHECK`; probe from the
  orchestrator).

```bash
docker run --rm -p 8094:8094 --env-file apps/po-box-server/.env \
  -e PRODUCTS_FILE=/etc/po-box/products.json po-box-server
```

Inside a container `localhost` is the container itself, so the Atlassian and Anthropic base URLs
in `.env` (the mocks on `localhost`) only work when they point at an address the container can
reach.

### Keeping the product text across restarts (Azure Container Apps)

The only thing to add is a volume at `/var/lib/po-box/context`; the image already points
`PRODUCT_CONTEXT_DIR` there. The share holds a few small text files (the README, changelog and code
map of each product, at most 48,000 characters each), so the smallest share is plenty. Only one
instance runs, so nothing else writes to it.

1. Create an Azure Files (SMB) share in a storage account, and register it with the Container Apps
   environment (use `--azure-file-account-key` instead of the identity options if the storage
   account has no managed-identity access set up):

   ```bash
   az containerapp env storage set \
     --name <environment> --resource-group <group> \
     --storage-name po-box-context --storage-type AzureFile --access-mode ReadWrite \
     --azure-file-account-name <storage-account> --azure-file-share-name po-box-context \
     --azure-file-identity system
   ```

2. Add the volume and its mount to the app (`az containerapp show -o yaml`, edit, then
   `az containerapp update --yaml`):

   ```yaml
   template:
     volumes:
       - name: product-context
         storageName: po-box-context
         storageType: AzureFile
         mountOptions: uid=65532,gid=65532,dir_mode=0755,file_mode=0644
     containers:
       - name: po-box-server
         volumeMounts:
           - volumeName: product-context
             mountPath: /var/lib/po-box/context
   ```

3. Check the first start's log: `product context loaded from files` with a `loaded` count above
   zero on every start after the first one. A warning `could not write the product context file`
   means the server cannot write to the share; it carries on with the text in memory only.

The `uid`, `gid` and mode options are the part to check. A mounted share is not owned by the image's
unprivileged user (65532) unless the mount options say so, and the Container Apps documentation
does not state the defaults. The values above are the ones Microsoft documents for Azure Files in
general; they have not been tried on a real environment yet, so confirm the log line in step 3.

A persisted file is only a warm start. The server still fetches at every start and replaces the file
when GitHub's text differs, so a new version never serves stale text for longer than that fetch
takes, and a volume does not freeze the context.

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
