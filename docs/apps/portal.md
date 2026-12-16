# The national health data portal (`portal-client` / `portal-server`)

What the portal rewrite is, how its content is modelled, and what is still missing before it can replace healthdata.nl.

A one-to-one rewrite of <https://www.healthdata.nl>, which ran on Drupal 11, in this workspace's
stack, so the portal can later be integrated with the other tools here (the federated catalog, the
data request service). The first goal is visual and content parity; features come after.

**Status.** All 202 pages of the old site (102 Dutch, 100 English) render in the new client with the
old layouts, URLs and facet filters, checked page by page in a real browser. **It is not ready to
replace the old site**: login has never run against a real Keycloak, the portal cannot render
without Keycloak being up, it is a client-rendered SPA (no server-side rendering, so no social
previews and soft 404s), search, cookie consent and analytics are not built, and nothing is
deployable yet. [Caveats and left-out pieces](#caveats-and-left-out-pieces) lists all of it, with what
each would take. Start there if you are deciding what to do next.

- [How the content got here](#how-the-content-got-here)
- [The content model](#the-content-model)
- [The client](#the-client)
- [Running and testing it](#running-and-testing-it)
- [Caveats and left-out pieces](#caveats-and-left-out-pieces)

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

---

# Caveats and left-out pieces

Everything below was true on 2026-10-31. "Verified" means exercised by a command someone can re-run;
anything else is stated as not verified.

## Read this first

1. **Login has never run for real.** The sandbox this was built in has no Docker, so the Keycloak
   login, logout, token and `/api/me` paths were never exercised end to end. `e2e/login.spec.ts` is
   written but has never run. Every other spec ran against a throwaway stand-in for Keycloak's
   discovery and silent-check endpoints (not committed).
2. **The portal depends on Keycloak just to render.** The client waits for a Keycloak session check
   (`check-sso`) before it starts, on every visit, for every visitor, signed in or not. Observed:
   with Keycloak unreachable the page stays **blank**. In browsers that block third-party cookies
   (Safari, Firefox by default) keycloak-js falls back to a full-page redirect to Keycloak and back on
   every load. The portal has no signed-in content, so none of this is needed to show a page. This was
   copied from the other clients, where every page needs auth; it should not stay this way (see
   [next steps](#suggested-order-of-work)).
3. **It is a client-rendered SPA.** Titles and descriptions are set in the browser after load; the
   old site's `og:*` tags, canonical URL and `hreflang` links are not emitted at all, link previews
   will be empty, and an unknown URL answers HTTP 200 with the not-found page (a soft 404, because
   the host serves `index.html` for everything). Search engines that do not run JavaScript see an empty
   page. Fixing this means server-side rendering or build-time prerendering. The content model does not
   have to change for either.
4. **The content is a frozen snapshot with no editing story.** It is as of 2026-10-30. Until the old
   site is switched off there are two sources of truth, and anything edited there afterwards is not
   here. A re-crawl overwrites the whole directory (hand edits included) and does not delete files of
   pages that have since disappeared: **delete `apps/portal-server/content` first**, as the crawl
   itself does not.
5. **Not deployable yet.** `environment.ts` carries placeholder production URLs
   (`https://api.portal.example.org`, `https://auth.example.org`) that must be set; there is no
   container image, deployment or hosting configuration; the API process serves the images itself;
   Lato is loaded from Google Fonts (the old site hosts it itself). See
   [production readiness](#production-readiness).
6. **Old addresses from outside the portal now 404.** Links inside the content were rewritten, but a
   bookmark, another site or a search engine that uses an old address (`/home`, a renamed page, a
   `/node/12` URL) gets the not-found page, because the portal has no redirect map. The crawl knows
   33 such aliases; it does not save them.

## What is and is not verified

Verified, and re-runnable:

| What                                                                                                                                               | How                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| All 202 pages render with the right heading, no console error, no failed request, no broken image, no sideways scroll at 1280 px and 390 px        | `e2e/all-pages.spec.ts`                                                      |
| Language switch, FAQ accordion, video click-to-load, 404, filtering/search/paging, in-page links, wide table on a phone                            | `e2e/pages.spec.ts`, `e2e/services.spec.ts`                                  |
| Every internal link in the content resolves (one known dead)                                                                                       | `cargo test -p portal-server`                                                |
| Lint, stylelint, 53 client unit tests, production build (383 kB initial, no budget warnings)                                                       | `pnpm nx run-many -t lint stylelint test build -p portal-client`             |
| clippy `-D warnings`, rustfmt, `cargo deny check`, `nx format:check`                                                                               | as CI runs them                                                              |
| Look of the home page, a service page, the services list, the FAQ, a content page with a video, the English home and the 404 at 1440 px and 390 px | compared by eye against screenshots of the live site (not an automated diff) |

**Not verified:**

- Real Keycloak: login, logout, token, `/api/me` (point 1 above).
- `pnpm nx e2e portal-client` itself. It does not load on the sandbox's Node 22 (the repo needs 24),
  and fails the same way for the existing clients, so the specs were run through a temporary
  Playwright config without the Nx preset. **The new CI e2e job has not run.** CI runs every client's
  `e2e` target, so the portal's is picked up automatically, and it now also pre-builds `portal-server`
  (one added line in `.github/workflows/ci.yml`); the existing note there says a cold `cargo run`
  exceeds Playwright's 60 s window, which is why.
- Any browser but Chromium; real phones; print.
- Accessibility with a tool or a screen reader (see [accessibility](#accessibility)); performance
  (no Lighthouse run).
- Pixel-level equality with the old site. Pages beyond the types listed above share the same blocks
  and are covered by the all-pages spec, but were not compared by eye.
- Hover, focus and active states against the old site.

## Left out on purpose

Each of these exists on healthdata.nl and is missing here. None is hard to understand; each is its own
piece of work.

| Missing                                            | On the old site                                                   | What it would take                                                                                                                                                                                                                                                                           |
| -------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Search**                                         | `/zoeken` and the header's search icon (Drupal Search API)        | An index over the 202 pages, built at crawl time or by the server, and a results page. The site content already carries the search field's labels (`site/*.json` → `search`); nothing uses them. The services list's own search matches title, category and description only, not page text. |
| **Cookie banner and consent**                      | A cookie dialog with settings, linked from the footer ("Cookies") | A consent component and the policy decision behind it. The footer link was dropped, as it had nothing to open.                                                                                                                                                                               |
| **Analytics**                                      | Matomo (`healthri.matomo.cloud`, site 3) and Microsoft Clarity    | Needs consent first. **Nothing is measured until this exists.** Whether to measure at all is a decision, not a task.                                                                                                                                                                         |
| **Sitemap page, `sitemap.xml`, `robots.txt`**      | `/sitemap`, linked from the footer; generated XML sitemap         | Generate from the content at build or serve time. The footer link was dropped, as there is no page behind it.                                                                                                                                                                                |
| **Redirects for old addresses**                    | Drupal's redirects (`/home`, renamed pages, `/node/N`)            | Persist the alias map the crawl already builds and answer 301s from the server (or the host).                                                                                                                                                                                                |
| **Drupal's own login (`/user`)**                   | A Drupal account system                                           | Replaced by Keycloak on purpose. The header button signs in and shows the user's name; there is no signed-in area and the client never calls `/api/me`.                                                                                                                                      |
| **Live figures**                                   | The front page counters ("65", "26", "39", "703")                 | Static strings today. The first three can be computed from the services; "703 datasets" should come from the catalog (the federated catalog is the natural source).                                                                                                                          |
| **Research phase, domain and portfolio filters**   | Defined in Drupal                                                 | Empty on the old site at crawl time, so absent here; the crawl picks them up if they get values.                                                                                                                                                                                             |
| **Responsive images**                              | `srcset` with several sizes                                       | One derivative per image is mirrored, so phones download the desktop-size picture.                                                                                                                                                                                                           |
| **Unlinked, unlisted pages**                       | Possibly some                                                     | Only pages in the sitemap, plus pages linked from them, were crawled. A page reachable by neither is not here.                                                                                                                                                                               |
| **Newsletter, LinkedIn, YouTube, the legal pages** | External links                                                    | Unchanged: they still point at health-ri.nl and the social sites.                                                                                                                                                                                                                            |

## Differences from healthdata.nl

- **Counts**: 47 distinct services for the Datagebruiker filter, not the old site's 49 (see above).
- **Light only.** A visitor with an OS dark theme gets the light site.
- **Videos** need a click before they load.
- **Service order** on the overview is the order the old site returned on the crawl day (its default
  order, which is itself unstable), not a rule the portal applies. There is no sort control, as the
  old site had none.
- **Footer**: no "Cookies" and no "Sitemap" link (above). The year is the browser's current year.
- **Links in body text** show no "leaves the site" mark (↗ or ✉); the old site marked them. Links in
  the footer, header and cards do.
- **Hand-tuned details**: the logo / site-name overlap, the dot grid at the header's right edge, the
  hero's wave image position and the sizes of the feature icons were matched by eye at 1440, 1280 and
  390 px. They can drift at widths in between, and the landing page's feature icons are lighter than
  the original's.
- **No animation.** The old dropdowns slide in; these appear.
- **Language switch** goes to the same page in the other language, or to that language's front page for
  the three Dutch pages with no English counterpart (`/opal`, `/gegevens-onboarden-op-onze-data-catalogus`,
  `/gegevens-aanvragen-uit-onze-data-catalogus`).
- **Dead links the old site already had**: one target, `/health-ri-servicedesk-detail`, is linked from
  five pages and is dead on the old site too (it answers 403). It is dead here, listed in the server
  test, and should be fixed in the content when someone decides where it should point.
- **Cross-language links** in the content (an English page linking to a Dutch address) are kept as
  they were; they work, and switch the visitor to Dutch.
- **Document language**: `<html lang>` follows the page's language; Dutch phrases inside an English
  page are not marked up.

## Production readiness

- **Configuration.** `src/environments/environment.ts` (the production build) holds placeholders for the
  API and Keycloak URLs; the client has no runtime configuration, so these are baked in per build.
  The server's `CONTENT_DIR`, `PORT`, `KEYCLOAK_ISSUER_URL` come from the environment as for the other
  servers.
- **Hosting.** The client is a static bundle that needs "serve `index.html` for every path". Without
  that, deep links 404. With it, every unknown path is a 200 (point 3 above). The server needs the
  content directory next to it and reads all of it into memory at start (about 1 MB of JSON).
- **Assets are served by the API process.** `tower-http`'s `ServeDir` sends `ETag` and
  `Last-Modified` but no `Cache-Control` and no compression, and there is no CDN. The client also derives asset URLs from the API base URL, so putting assets on a
  CDN means a second configured URL.
- **No hardening at the edge.** No CSP, `X-Frame-Options`, `Referrer-Policy` or similar headers
  (neither the API nor the static host sets them); CORS is `permissive()` as in the other servers
  (harmless for public `GET`s, worth tightening); no rate limiting.
- **Fonts.** Lato comes from Google Fonts via `index.html`, so every visitor's address goes to Google.
  The old site self-hosts it. The other clients and the shared theme's README do the same; the fix
  (self-hosting a pinned `woff2`) belongs in the shared theme.
- **Performance.** First paint waits for Keycloak's check, then two API calls (site, page), with no
  HTTP caching on the API (no `ETag`/`Cache-Control`). Angular logs `NG0913` for the large hero and card
  images (plain `<img>`, not `NgOptimizedImage`, nothing marked high priority). No Lighthouse run.
- **Repository size.** The content is 15 MB in git, mostly images; a re-crawl that changes images adds
  to history each time. Fine now; consider object storage or LFS once editors take over.
- **CI.** `nx format:check`, `run-many -t lint stylelint test build` and `cargo deny` cover the portal
  with no change; e2e is described above. No `typecheck` target exists for any project.

## Privacy and security

- **Rich text** is trusted editorial HTML, rendered through Angular's sanitizer, which drops anything
  unsafe. The one deliberate bypass is the video `<iframe src>`, only for a URL built from a validated
  host and id (`VideoEmbedService`); a crafted URL gets no player.
- **Third parties**: Vimeo and YouTube load only after a click (YouTube through its no-cookie host,
  Vimeo with `dnt=1`); Google Fonts loads always (above); Keycloak is contacted on every visit (point
  2), which is first-party infrastructure but means every anonymous visit touches the identity
  provider. No analytics runs.
- **Search and filter text never leaves the browser**: the services list filters in memory and the
  URL's filter parameters are not sent to the server. (The server's access log records page paths.)
- **URL input is hardened** where it reaches code: filter keys cannot reach `Object.prototype`
  (`ServiceFilterService`, with a spec), and in-page and portal links are routed in-app, not by the
  document's `<base href>`.
- The bearer-token interceptor is configured as in the other clients but nothing in the portal calls a
  protected endpoint, so no token is ever sent.

## Accessibility

**Not audited**: no axe run, no screen-reader pass, no keyboard walk-through, no zoom/reflow testing
beyond the 390 px check.

Contrast was measured for the portal's colour pairs (WCAG AA wants 4.5:1 for normal text, 3:1 for large
text and controls): body text 15.5, links 6.7, hero text on navy 8.0, footer text 12.6, white on the
button navy 10.7, the login icon 9.9, counter numbers 9.9, breadcrumb and category links 4.7, the tag
badge 4.7, the accordion border 3.7. **One pair fails: the facet counts**, "(39)" in the filter panel,
at 4.33:1 on the panel's blue tint (14 px text). It is the old site's own colour pair.

Known gaps in behaviour: the dropdowns close on `Esc` only while focus is inside them and have no
arrow-key support; the mobile menu has no focus trap, does not return focus to its button and does not
lock page scroll; the results region is `aria-live="polite"` and may be chatty while typing. The
accordion uses native `<details>` (keyboard and state handled by the browser); there is a skip link;
the language switcher and header navigation have accessible names.

## Content and crawler caveats

- **It depends on the old site's markup.** A new Drupal paragraph type makes the crawl report an
  unknown paragraph rather than guess; a page type with a different shape needs a layout here.
- **It needs the network and the old site up**, takes under a minute, retries a failed page request three
  times and a services list up to eight passes where the old site's paging is unstable. It does not
  check the files it downloads.
- **Icons are named by a hash of their content**, so an icon edit on the old site renames the file.
- **Images are the old site's derivatives** (`files/styles/<name>/public/…`), not the originals.
- **Alt text is whatever editors wrote**; some images have an empty `alt`. Not audited.
- **Discovered pages**: a link to a page missing from the sitemap is followed; a link to something
  without a title (the generated sitemap page) is not.
- **The crawl's output is committed.** Review a re-crawl's diff the way you would any content change:
  a changed page in the diff is a change on the old site.

## Test coverage gaps

- Components have little unit coverage: the logic is in services (tested), `RichText` and `Link` have
  specs, and the rest (layout, blocks, page components) is covered by the browser specs rather than
  by unit tests.
- No automated visual regression (the repo's `e2e-visual` approach needs the pinned Playwright image).
  Look is checked by eye.
- The hand-written e2e specs name real pages and real strings from the crawl on purpose; a re-crawl
  that renames one fails them, and the fix is to update the spec.
- `e2e/login.spec.ts` has never run (point 1).
- No test for the keyboard and focus behaviour of the dropdowns and the mobile menu.

## Suggested order of work

Each item notes whether it needs a decision first.

1. **Stop gating rendering on Keycloak** (decision: how should a public page know about a session?).
   The simplest answer is to start Keycloak only when the visitor presses "Inloggen", or when a session
   hint exists, so the portal renders without it. Removes caveat 2 entirely.
2. **Run the login flow against the real stack** (needs Docker): `pnpm nx e2e portal-client`, then fix
   whatever the unrun login spec and the new CI job turn up.
3. **Server-side rendering or prerendering** (decision: SSR runtime or build-time prerender). Fixes
   social previews, canonical/`hreflang` tags and soft 404s; the sitemap's URLs make prerendering
   straightforward.
4. **Make it deployable** (decision: where it runs): production configuration, container images,
   cache and security headers, assets on a CDN, self-hosted Lato.
5. **Redirects for old addresses**, then **`robots.txt`/`sitemap.xml`/the sitemap page**. Do these
   before pointing the domain at the portal.
6. **Consent and analytics** (decision: measure or not, and how). Then the footer's "Cookies" link
   returns.
7. **Search.**
8. **Accessibility audit** with a tool and a keyboard/screen-reader pass; fix the facet-count contrast
   and the menu focus handling.
9. **Live figures** from the catalog, and the front page counters.
10. **Decide who owns the content** (decision: edit in this repo, or a CMS) and then delete
    `scripts/crawl-healthdata.mjs`.
