# The national health data portal (`portal-client` / `portal-server`)

A one-to-one rewrite of <https://www.healthdata.nl>, which ran on Drupal 11, in this workspace's
stack, so the portal can later be integrated with the other tools here (the federated catalog, the
data request service). The first goal is visual and content parity; features come after.

**Status.** All 202 pages of the old site (102 Dutch, 100 English) render in the new client with the
old layouts, URLs and facet filters, checked page by page in a real browser. **It is not ready to
replace the old site**: login has never run against a real Keycloak, the portal cannot render
without Keycloak being up, it is a client-rendered SPA (no server-side rendering, so no social
previews and soft 404s), search, cookie consent and analytics are not built, and nothing is
deployable yet. [Caveats and left-out pieces](remaining-work.md) lists all of it, with what
each would take. Start there if you are deciding what to do next.

- [How the content got here](#how-the-content-got-here)
- [The content model](#the-content-model)
- [The client](#the-client)
- [Running and testing it](#running-and-testing-it)
- [Caveats and left-out pieces](remaining-work.md)

## How the content got here

There was no source to start from, so the portal's content is a crawl of the live site, taken on
2026-10-30:

```
node scripts/crawl-healthdata.mjs      # rewrites apps/portal-server/content
```

The script reads the site's `sitemap.xml`, fetches every page (Dutch and English), parses it in a
Playwright page with JavaScript disabled, and writes typed JSON plus the images, icons and PDFs those
pages use. The generated `apps/portal-server/content` (358 files, 15 MB, 150 of them assets) is
committed and is what the server serves.

- **Deterministic**: the same site gives byte-identical files, formatted by Prettier so the
  repo's `format:check` covers them. It is a migration tool: once editors work in this repo's
  content (or a CMS replaces it), delete it.
- **Links are resolved at crawl time.** Content linked pages by old Drupal addresses (`/node/173`,
  renamed aliases) that the old site redirected. The script follows those redirects on the old site
  and rewrites the links to the final address (33 of them), crawls pages that exist but are not in
  the sitemap (one), and mirrors uploads linked as plain URLs (two PDFs). One link target is dead on
  the old site too and stays dead (see below).
- **It checks itself.** A content page whose captured text is under 85% of what the page holds, an
  unknown paragraph type, a facet list that does not add up to the count the site shows, or a link
  that leads nowhere is reported at the end rather than silently dropped.
- Rich text keeps the editors' HTML minus `style`/`data-*` attributes and inline SVG (Angular's
  sanitizer would drop them anyway). `id` attributes, which the sanitizer also drops, are carried as an
  `anchor-<id>` class and restored by `RichText`, so in-page links such as the step-by-step guides'
  tables of contents keep working.
- **The services overview is the one place the old site misbehaves.** Its paged results are not in a
  stable order between requests, so the script repeats the crawl of each filtered list until one pass
  has as many rows as the count the site displays. Its role filter says "Datagebruiker (49)", but its
  own list for that filter repeats two services, so there are 47 distinct ones; the portal counts
  distinct services.

## The content model

`apps/portal-server/src/model.rs` is the one definition of every JSON shape; the client's
`core/api-types.ts` is generated from it (`nx run portal-client:generate-types`). The server reads the
files with `deny_unknown_fields` and loads everything at startup, so a content problem stops the
server rather than showing up on a page.

- **Site chrome** per language (`site/<lang>.json`): header, footer and every interface string
  ("Inloggen", "Filters", …). The client holds no user-facing text of its own.
- **Pages** (`pages/<lang>/*.json`): a kind (`landing-page`, `page`, `service`, `overview`) plus a list
  of blocks (`text`, `highlight`, `expander`, `quote`, `video`, `reference_list`, `cards`, `features`,
  `two_columns`), the old site's Drupal paragraph types. Today: 130 services, 68 pages, 2 landing pages,
  2 overviews; 401 text blocks, 55 highlights, 38 accordions, 16 quotes, 12 videos, 10 card grids,
  5 reference lists, 2 feature bands, 1 two-column block.
- **Services** (`services/<lang>.json`): every service and its facet values; the client filters in
  memory (65 services), using the old site's query parameters (`?f[0]=roles:58&page=1`) so existing
  links to a filtered list still work.
- **Not-found** (`not-found/<lang>.json`): what the old site showed for a missing page.
- URLs are the old site's, Dutch at the root and English under `/en`.
- Asset paths (`files/…`, `icons/…`) are relative to the server's `/assets` route; the client builds
  the URL. In rich text and link fields they appear as `asset:files/…`.

## The client

Pages are data, not routes: one catch-all route hands the path to `ContentPage`, which asks the
server what is there and renders the layout for its kind. `LocationService` (path and language),
`PageService` and `SiteService` hold what is shown; components stay presentational and the rules
(language switch targets, anchor menu, service filtering, video embeds) live in tested services.

- Styling reads the shared `@health-ri/theme` plus the portal's own `src/_app-tokens.scss` (its larger
  type scale and a few blues, all measured from the old site's computed styles). It is **light only**:
  `index.html` pins `data-theme="light"` because the old site has no dark mode and the portal's extra
  tokens have no measured dark values.
- Icons are CSS masks over SVG files, so they follow the text colour. The old site thickened its
  hairline icons in CSS, which a mask cannot see; the crawl bakes the stroke width into the files.
- Videos load from Vimeo/YouTube only after the visitor presses play, and Vimeo is asked not to track.
- Headings break long Dutch compounds (`hyphens: auto`, `overflow-wrap`), tables scroll inside their
  own box, and the "on this page" menu and in-page links scroll (router anchor scrolling is on).

## Running and testing it

```
docker compose up -d                                   # Keycloak
cp apps/portal-server/.env.example apps/portal-server/.env
pnpm nx serve portal-server                            # :8085
pnpm nx serve portal-client                            # :4203
pnpm nx run-many -t lint stylelint test build -p portal-client
pnpm nx e2e portal-client                              # needs the Keycloak above and Node 24
cargo test -p portal-server                            # loads the real committed content
```

What the tests cover: unit specs for the services (filtering, links, assets, language switch, anchor
menu, video embeds, content access) and `RichText`/`Link`; server tests that load the real content and
check alternates, services against pages, the not-found pages and that **every internal link in the
content resolves** (one known dead link is listed in the test with the reason); and Playwright specs for
the main flows plus **one test per page of the old site** (`e2e/all-pages.spec.ts`: heading, no console
errors, no failed or broken requests, no sideways scrolling at desktop and phone width). That last spec
reads its page list from the content files, so a re-crawl is covered without editing it.
