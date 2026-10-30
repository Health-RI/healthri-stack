# The national health data portal (`portal-client` / `portal-server`)

A one-to-one rewrite of <https://www.healthdata.nl>, which ran on Drupal 11, in this workspace's
stack, so the portal can later be integrated with the other tools here (the federated catalog, the
data request service). The first goal is visual and content parity; features come after.

## How the content got here

There was no source to start from, so the portal's content is the crawl of the live site:

```
node scripts/crawl-healthdata.mjs      # rewrites apps/portal-server/content
```

The script fetches every page in the site's sitemap (Dutch and English), parses it in a Playwright
page with JavaScript disabled, and writes typed JSON plus the images and icons those pages use. The
generated `apps/portal-server/content` is committed and is what the server serves. Treat the script
as a migration tool: once editors work in this repo's content (or a CMS replaces it), delete it.

- **Deterministic.** The same site gives the same files. The services overview is the one place the
  site misbehaves — its paged results are not in a stable order between requests — so the script
  collects each filtered list until a pass has as many rows as the count the site shows, and reports
  a problem if it never does.
- **Counts differ from the old site in one place, on purpose.** The old site's role filter says
  "Datagebruiker (49)" but its own list for that filter repeats two services, so there are 47
  distinct ones. The portal counts distinct services.
- **It checks itself.** A page whose captured text is under 85% of what the page contains, or a
  paragraph type the script doesn't know, is reported rather than silently dropped.
- Rich text keeps the editors' HTML, minus `style`/`data-*` attributes and inline SVG (Angular's
  sanitizer would drop them anyway).

## The content model

`apps/portal-server/src/model.rs` is the one definition of every JSON shape; the client's
`core/api-types.ts` is generated from it (`nx run portal-client:generate-types`). The server reads
the files with `deny_unknown_fields` and loads everything at startup, so a content problem stops the
server rather than showing up on a page.

- **Site chrome** per language (`site/<lang>.json`): header, footer and every interface string
  ("Inloggen", "Filters", …). The client holds no user-facing text of its own.
- **Pages** (`pages/<lang>/*.json`): a kind (`landing-page`, `page`, `service`, `overview`) plus a
  list of blocks (`text`, `highlight`, `expander`, `quote`, `video`, `reference_list`, `cards`,
  `features`, `two_columns`) — the old site's Drupal paragraph types.
- **Services** (`services/<lang>.json`): every service and its facet values; the client filters in
  memory (65 services), using the old site's query parameters (`?f[0]=roles:58&page=1`) so existing
  links to a filtered list still work.
- **Not-found** (`not-found/<lang>.json`): what the old site showed for a missing page.
- URLs are the old site's, Dutch at the root and English under `/en`, so existing links and search
  engine entries keep working.

## The client

Pages are data, not routes: one catch-all route hands the path to `ContentPage`, which asks the
server what is there and renders the layout for its kind. `LocationService` (path and language),
`PageService` and `SiteService` hold what is shown; components stay presentational and the rules
(language switch targets, anchor menu, service filtering, video embeds) live in tested services.

- Styling reads the shared `@health-ri/theme` plus the portal's own `src/_app-tokens.scss` (its
  larger type scale and a few blues, all measured from the old site's computed styles). The portal is
  **light only**: `index.html` pins `data-theme="light"` because the old site has no dark mode and
  the portal's extra tokens have no measured dark values.
- Icons are CSS masks over SVG files, so they follow the text colour. The old site thickened its
  hairline icons in CSS; the crawl bakes the width into the files.
- Videos load from Vimeo/YouTube only after the visitor presses play, and Vimeo is asked not to track.
  The old site gated them behind its cookie banner, which the portal does not have yet.

## Not carried over yet

These exist on healthdata.nl and are deliberately missing; each is its own piece of work.

- **Search** (`/zoeken`, and the header's search icon): needs an index over the content.
- **Cookie banner and analytics** (Matomo, Microsoft Clarity, the cookie settings link in the footer).
  Nothing is tracked until a consent mechanism exists.
- **The sitemap page** (`/sitemap`, linked from the footer) and `robots.txt`/`sitemap.xml`.
- **Drupal's own login** (`/user`): login is Keycloak here; the header button signs in and shows the
  user's name, and there is no signed-in area yet.
- **Live figures**: the front page's counters, including "703 datasets", are static content; the
  dataset count should come from the catalog.
- **Server-side rendering / prerendering** for search engines and first paint. The client is a plain
  SPA today. Because every page is data, adding `@angular/ssr` (or build-time prerendering of the
  sitemap's URLs) later does not change the content model.
- Remaining Drupal pages are all crawled; only the page *types* above have layouts, so a page with a
  new paragraph type fails the crawl (reported as "unknown paragraph") until it gets a block.

## Running it

```
docker compose up -d                                   # Keycloak
cp apps/portal-server/.env.example apps/portal-server/.env
pnpm nx serve portal-server                            # :8085
pnpm nx serve portal-client                            # :4203
pnpm nx e2e portal-client                              # needs the Keycloak above and Node 24
```

The `e2e` target needs Node 24 (the version the workspace requires); on an older Node the Nx
Playwright preset fails to load for every app, not just this one.
