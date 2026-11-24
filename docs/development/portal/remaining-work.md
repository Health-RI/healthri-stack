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

Ordered by what blocks what. `note` blocks need a decision first; `danger` blocks can be built
as soon as someone picks them up. Statuses are as of 2026-10-31.

??? note "1. Stop gating rendering on Keycloak"
    **Decision:** how should a public page know about a session?

    The simplest answer is to start Keycloak only when the visitor presses "Inloggen", or when a
    session hint exists, so the portal renders without it. Removes caveat 2 entirely.

    **Status:** Decision needed

??? danger "2. Run the login flow against the real stack"
    Needs Docker: `pnpm nx e2e portal-client`, then fix whatever the unrun login spec and the new
    CI job turn up.

    **Status:** Planned

??? note "3. Server-side rendering or prerendering"
    **Decision:** SSR runtime or build-time prerender.

    Fixes social previews, canonical/`hreflang` tags and soft 404s; the sitemap's URLs make
    prerendering straightforward.

    **Status:** Decision needed

??? note "4. Make it deployable"
    **Decision:** where it runs.

    Production configuration, container images, cache and security headers, assets on a CDN,
    self-hosted Lato.

    **Status:** Decision needed

??? danger "5. Redirects for old addresses, robots.txt and sitemap"
    Redirects for old addresses first, then `robots.txt`, `sitemap.xml` and the sitemap page. Do
    these before pointing the domain at the portal.

    **Status:** Planned

??? note "6. Consent and analytics"
    **Decision:** measure or not, and how.

    Then the footer's "Cookies" link returns.

    **Status:** Decision needed

??? danger "7. Search"
    **Status:** Planned

??? danger "8. Accessibility audit"
    With a tool and a keyboard/screen-reader pass; fix the facet-count contrast and the menu focus
    handling.

    **Status:** Planned

??? danger "9. Live figures"
    From the catalog, and the front page counters.

    **Status:** Planned

??? note "10. Decide who owns the content"
    **Decision:** edit in this repo, or a CMS.

    Then delete `scripts/crawl-healthdata.mjs`.

    **Status:** Decision needed
