#!/usr/bin/env node
// One-off migration tool: turns https://www.healthdata.nl (a Drupal 11 site) into the static content
// files `apps/portal-server` serves, so the portal can be rebuilt without access to the CMS.
//
//   node scripts/crawl-healthdata.mjs [outputDir]      (default: apps/portal-server/content)
//
// It is re-runnable and deterministic for unchanged source pages, but it is not part of any build:
// the generated files are committed, and once the portal becomes the system of record this script
// should be deleted rather than maintained.
//
// How it works: every page is fetched as plain HTML (the site is fully server-rendered) and parsed in
// a Playwright page with JavaScript disabled, so the extractor below can use the real DOM API without
// executing any of the site's scripts (analytics, cookie banner, ...). Drupal "paragraphs" become a
// small typed block vocabulary (see `extractBlock`); the same names are the Rust DTO's variants in
// `apps/portal-server/src/content.rs`. Images and icons are mirrored into `<outputDir>/assets`.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { chromium } from '@playwright/test';

const ORIGIN = 'https://www.healthdata.nl';
const OUTPUT_DIR = process.argv[2] ?? 'apps/portal-server/content';
const ASSET_DIR = join(OUTPUT_DIR, 'assets');
const CONCURRENCY = 4;
const LANGUAGES = ['nl', 'en'];
/** Drupal serves every upload under this prefix; the content files refer to it as `asset:files/…`. */
const FILES_PREFIX = '/sites/default/files/';
const THEME_PREFIX = '/themes/custom/healthri_portal/';
const ASSET_MARKER = 'asset:';
/** Prefix of the class that carries an element's former `id`; `RichText` in portal-client reads it. */
const ANCHOR_CLASS_PREFIX = 'anchor-';
const MAX_COLLECT_ATTEMPTS = 8;
const MAX_RESULT_PAGES = 20;
const MAX_DISCOVERY_ROUNDS = 3;
/** Strings the previous site never showed (its login was handled by Drupal itself), per language. */
const LOGOUT_LABEL = { nl: 'Uitloggen', en: 'Log out' };
/** Paths no page exists at, to capture what the CMS shows for one. */
const NOT_FOUND_PATH = { nl: '/pagina-bestaat-niet', en: '/en/page-does-not-exist' };
const SERVICE_FACETS = [
  'service_category',
  'research_phases',
  'roles',
  'domains',
  'portfolios',
  'providers',
];

// ---------------------------------------------------------------------------------------------
// Runs inside the (script-free) browser page. Must be self-contained: Playwright serializes it.
// ---------------------------------------------------------------------------------------------

function extractPage({ origin, anchorPrefix }) {
  const q = (selector, root = document) => root.querySelector(selector);
  const qa = (selector, root = document) => [...root.querySelectorAll(selector)];
  const text = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const stripOrigin = (url) => {
    const path = url?.startsWith(origin) ? url.slice(origin.length) || '/' : url;
    return { '/home': '/', '/en/home': '/en' }[path] ?? path; // the front page's aliases
  };
  const link = (a) => ({ label: text(a), url: stripOrigin(a.getAttribute('href')) });
  const image = (img) =>
    img
      ? {
          src: img.getAttribute('src'),
          alt: img.getAttribute('alt') ?? '',
          width: Number(img.getAttribute('width')) || null,
          height: Number(img.getAttribute('height')) || null,
        }
      : null;
  const svgOf = (root) => {
    const svg = q('svg', root);
    if (!svg) return null;
    const copy = svg.cloneNode(true);
    copy.removeAttribute('width');
    copy.removeAttribute('height');
    copy.removeAttribute('aria-hidden');
    copy.removeAttribute('focusable');
    return copy.outerHTML;
  };
  const rich = (el) => {
    if (!el) return '';
    const copy = el.cloneNode(true);
    for (const a of qa('a[href]', copy))
      a.setAttribute('href', stripOrigin(a.getAttribute('href')));
    for (const dead of qa('script, style, svg', copy)) dead.remove();
    // Layout hints and CMS bookkeeping: Angular's sanitizer would drop them at render time anyway.
    for (const el of [copy, ...qa('*', copy)]) {
      for (const name of el.getAttributeNames()) {
        if (name === 'style' || name.startsWith('data-')) {
          el.removeAttribute(name);
        } else if (name === 'id') {
          // Angular's sanitizer drops `id`, which would orphan in-page links (`#chapter_1`); a class
          // survives it, and the client turns it back into an id (see `RichText`).
          el.classList.add(`${anchorPrefix}${el.getAttribute('id')}`);
          el.removeAttribute('id');
        }
      }
    }
    // `src` already points at the largest derivative; the responsive set would keep linking the CMS.
    for (const img of qa('img', copy))
      for (const attribute of ['srcset', 'sizes', 'loading']) img.removeAttribute(attribute);
    return copy.innerHTML.replace(/>\s+</g, '><').trim();
  };
  /** The paragraphs inside `root` whose closest enclosing paragraph is `owner` (null: none at all). */
  const paragraphsOwnedBy = (root, owner) =>
    qa('.paragraph', root).filter((p) => p.parentElement.closest('.paragraph') === owner);
  const field = (name, root) => q(`.field--name-${name}`, root);

  const extractBlock = (p) => {
    const type = [...p.classList]
      .find((c) => c.startsWith('paragraph--type--') && c.split('--').length === 3)
      ?.slice('paragraph--type--'.length);
    switch (type) {
      case 'text':
        return { type: 'text', html: rich(field('field-text', p)) };
      case 'highlight':
        return {
          type: 'highlight',
          title: text(q('.highlight__content h2, .highlight__content h3', p)),
          html: rich(field('field-text', p)),
          image: image(q('.highlight__image img', p)),
          image_align: /image-align-left/.test(p.className) ? 'left' : 'right',
        };
      case 'expander':
        return {
          type: 'expander',
          title: text(q(':scope > h2, :scope > h3', p)),
          items: qa('.paragraph--type--expander-item', p).map((item) => ({
            title: text(q('.accordion-button', item)),
            html: rich(q('.accordion-body', item)),
          })),
        };
      case 'quote':
        return {
          type: 'quote',
          image: image(q('.quote__image img', p)),
          title: text(field('field-title', p)),
          text: text(field('field-author', p)),
        };
      case 'video-embed': {
        const frame = q('iframe', p);
        const oembed = new URL(frame.getAttribute('data-src') ?? frame.getAttribute('src'), origin);
        return {
          type: 'video',
          source_url: oembed.searchParams.get('url'),
          title: frame.getAttribute('title') ?? '',
        };
      }
      case 'reference-list':
        return {
          type: 'reference_list',
          title: text(q(':scope > h2, :scope > h3', p)),
          items: qa('.paragraph--type--reference-list-item a', p).map(link),
        };
      case 'cards':
        return {
          type: 'cards',
          cards: qa('.card', p).map((card) => ({
            title: text(q('.card__title', card)),
            image: image(q('img', card)),
            html: q('.card__text', card) ? rich(q('.card__text .text-formatted', card)) : null,
            link: link(q('.card__icons a', card)),
          })),
        };
      case 'two-columns':
        return {
          type: 'two_columns',
          left: paragraphsOwnedBy(q('.left-column', p), p).map(extractBlock),
          right: paragraphsOwnedBy(q('.right-column', p), p).map(extractBlock),
        };
      case 'features':
        return {
          type: 'features',
          features: qa('.paragraph--type--feature', p).map((f) => ({
            icon_svg: svgOf(q('.feature', f)),
            title: text(q('h2, h3', f)),
            html: rich(q('p', f)),
            link: link(q('a.btn', f)),
          })),
        };
      default:
        return { type: 'unknown', paragraph_type: type ?? '', html: rich(p) };
    }
  };

  const article = q('article.node');
  const kind = [...article.classList]
    .find((c) => c.startsWith('node--type-'))
    .slice('node--type-'.length);
  const meta = (selector) => q(selector)?.getAttribute('content') ?? null;
  const introEl = q('.node__introduction') ?? q('.node__head-introduction');
  const introText = introEl ? (q('.text-formatted', introEl) ?? introEl) : null;

  const page = {
    kind: kind === 'system-page' ? 'page' : kind,
    title: text(q('h1.node__head-title')),
    document_title: document.title,
    description: meta('meta[name="description"]'),
    alternates: qa('link[rel="alternate"][hreflang]').map((l) => ({
      lang: l.getAttribute('hreflang'),
      url: stripOrigin(l.getAttribute('href')),
    })),
    breadcrumbs: qa('.breadcrumb li').map((li) => {
      const a = q('a', li);
      return { label: text(li), url: a ? stripOrigin(a.getAttribute('href')) : null };
    }),
    introduction_html: introEl
      ? rich(introText)
          .replace(/^<p>|<\/p>$/g, '')
          .replace(/^(<br>|&nbsp;|\s)+|(<br>|&nbsp;|\s)+$/g, '')
      : null,
    // The services overview has no paragraphs: its content is the filtered list, built separately.
    body: q('.node__paragraphs')
      ? paragraphsOwnedBy(q('.node__paragraphs'), null).map(extractBlock)
      : [],
  };

  if (kind === 'landing-page') {
    page.hero = image(q('.node__hero img'));
    page.calls_to_action = qa('.cta-wrapper a').map((a) => ({
      label: text(q('.cta-text', a)),
      url: stripOrigin(a.getAttribute('href')),
      icon_svg: svgOf(q('.cta-text', a)),
    }));
    page.counters = qa('.counter').map((c) => ({
      value: text(q('.counter__number', c)),
      link: link(q('.counter__title a', c)),
    }));
  }

  if (kind === 'service') {
    page.service = {
      providers: qa('.sidebar-image .field--name-field-service-provider > .field__item').map(
        (item) => ({
          logo: image(q('img', item)),
          url: q('a', item) ? stripOrigin(q('a', item).getAttribute('href')) : null,
        }),
      ),
      properties: qa('.sidebar-panel .panel-item').map((item) => ({
        label: text(q('.panel-label', item)),
        values: q('.panel-badges', item)
          ? qa('.panel-badges a', item).map(link)
          : [{ label: text(q('.panel-text', item)), url: null }],
      })),
    };
  }

  // Everything the extractor did not capture is a content bug worth knowing about.
  page.coverage = {
    source_words: text(q('.node__content', article)).split(' ').filter(Boolean).length,
  };
  return page;
}

/** The site-wide chrome (header, footer, UI strings) as seen on one language's home page. */
function extractChrome({ origin }) {
  const q = (selector, root = document) => root.querySelector(selector);
  const qa = (selector, root = document) => [...root.querySelectorAll(selector)];
  const text = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const stripOrigin = (url) => {
    const path = url?.startsWith(origin) ? url.slice(origin.length) || '/' : url;
    return { '/home': '/', '/en/home': '/en' }[path] ?? path; // the front page's aliases
  };
  const link = (a) => ({ label: text(a), url: stripOrigin(a.getAttribute('href')) });
  const svgOf = (root) => {
    const svg = q('svg', root);
    if (!svg) return null;
    const copy = svg.cloneNode(true);
    for (const attribute of ['width', 'height', 'aria-hidden', 'focusable'])
      copy.removeAttribute(attribute);
    return copy.outerHTML;
  };
  const withIcon = (a) => ({ ...link(a), icon_svg: svgOf(a) });
  const menu = (root) =>
    qa(':scope > li', root).map((li) => {
      const a = q(':scope > a', li);
      const children = q(':scope > ul', li);
      return {
        label: text(a),
        url: children ? null : stripOrigin(a.getAttribute('href')),
        children: children ? qa(':scope > li > a', children).map(link) : [],
      };
    });

  const header = q('header.header');
  const footer = q('footer.footer');
  const logo = q('.header-bottom .site-logo img', header);
  const search = q('#block-search-off-canvas form');
  return {
    site_name: text(q('.header-bottom .site-name', header)),
    brand: {
      logo: logo.getAttribute('src'),
      footer_logo: q('.site-logo img', footer).getAttribute('src'),
      alt: logo.getAttribute('alt'),
    },
    entries: {
      current_label: text(q('.dropdown-entries > button span', header)),
      items: qa('.dropdown-entries .dropdown-menu a', header).map((a) => ({
        ...withIcon(a),
        current: a.classList.contains('active'),
        secondary: a.classList.contains('alt'),
      })),
    },
    service_desk: withIcon(q('.service-desk', header)),
    languages: qa(
      '.language-switcher-language-url li a, #block-healthri-portal-language-switcher li a',
      header,
    )
      .filter(
        (a, i, all) =>
          all.findIndex((b) => b.getAttribute('hreflang') === a.getAttribute('hreflang')) === i,
      )
      .map((a) => ({ code: a.getAttribute('hreflang'), label: text(a) })),
    language_current: {
      code: q('.lang-selector', header).className.match(/current-language--(\w+)/)[1],
      label: text(q('.lang-selector span', header)),
      icon_svg: svgOf(q('.lang-selector', header)),
      arialabel: q('.lang-selector', header).getAttribute('aria-label'),
    },
    login: {
      label: text(q('.login-link .text', header)),
      icon_svg: svgOf(q('.login-link', header)),
    },
    nav: menu(q('.header-bottom .navbar-nav', header)),
    search: {
      action: search.getAttribute('action'),
      label: text(q('label', search)),
      placeholder: q('input[type=text]', search).getAttribute('placeholder'),
      submit: q('input[type=submit]', search).value,
      icon_svg: svgOf(q('.header-bottom', header)?.querySelector('[class*="search"]')),
    },
    footer: {
      info_html: q('#block-healthri-portal-footerinfo .text-formatted', footer)
        .innerHTML.replace(/>\s+</g, '><')
        .trim(),
      logos: qa('.logos article', footer).map((article) => {
        const img = q('img', article);
        return img
          ? { src: img.getAttribute('src'), alt: img.getAttribute('alt') ?? '', svg: null }
          : { src: null, alt: '', svg: svgOf(article) };
      }),
      primary: qa('#block-healthri-portal-primary-footer-menu a', footer).map(link),
      secondary: qa('#block-healthri-portal-secondary-footer-menu a', footer).map(link),
      social: qa('.footer-socials li a', footer).map((a) => ({
        label: text(q('span:not(.visually-hidden)', a)),
        url: a.getAttribute('href'),
        icon_svg: svgOf(a),
      })),
      legal: qa('a', qa('nav', footer).at(-1)).map(link),
    },
    labels: {
      skip_link: text(q('.skip-link')),
      menu: text(q('.off-canvas-toggle span', header)),
      menu_close: text(q('.offcanvas .btn-close span')),
      menu_heading: text(q('.offcanvas-header h2')),
      main_navigation: text(q('.header-bottom nav h2', header)),
    },
  };
}

/** The visually hidden heading of the breadcrumb on a content page. */
function extractBreadcrumbLabel() {
  return document.querySelector('#system-breadcrumb').textContent.trim();
}

/** The services overview: facet definitions, result count text and every card on the page. */
function extractServices({ origin }) {
  const q = (selector, root = document) => root.querySelector(selector);
  const qa = (selector, root = document) => [...root.querySelectorAll(selector)];
  const text = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const stripOrigin = (url) => {
    const path = url?.startsWith(origin) ? url.slice(origin.length) || '/' : url;
    return { '/home': '/', '/en/home': '/en' }[path] ?? path; // the front page's aliases
  };
  const image = (img) =>
    img
      ? {
          src: img.getAttribute('src'),
          alt: img.getAttribute('alt') ?? '',
          width: Number(img.getAttribute('width')) || null,
          height: Number(img.getAttribute('height')) || null,
        }
      : null;
  const svgOf = (root) => {
    const svg = q('svg', root);
    if (!svg) return null;
    const copy = svg.cloneNode(true);
    for (const attribute of ['width', 'height', 'aria-hidden', 'focusable'])
      copy.removeAttribute(attribute);
    return copy.outerHTML;
  };
  const overview = q('#services-overview');
  return {
    heading: text(q('.filter-wrapper h2', overview)),
    results_text: text(q('.results-count', overview)),
    filter_toggle: text(q('.filter-toggle', overview)),
    filter_toggle_icon_svg: svgOf(q('.filter-toggle', overview)),
    search: {
      label: text(q('.views-exposed-form label', overview)),
      placeholder: q('.views-exposed-form input[type=text]', overview).getAttribute('placeholder'),
      submit: q('.views-exposed-form input[type=submit]', overview).value,
    },
    pager_label: text(q('.pager h4')),
    facets: qa('[data-drupal-block-facet-id]', overview).map((block) => ({
      id: block.getAttribute('data-drupal-block-facet-id'),
      label: text(q('.facet__toggle-text', block)),
      values: qa('input[data-filter-url]', block).map((input) => ({
        // On a filtered page the URL also carries the active filters, so find this facet's own entry.
        id: [...new URL(input.getAttribute('data-filter-url'), origin).searchParams.values()]
          .find((entry) => entry.startsWith(`${block.getAttribute('data-drupal-block-facet-id')}:`))
          ?.split(':')[1],
        label: text(q('label', input.closest('.form-item'))).replace(/\s*\(\d+\)$/, ''),
        count: Number(
          text(q('.facet-item__count', input.closest('.form-item'))).replace(/\D/g, ''),
        ),
      })),
    })),
    cards: qa('.view-content .card--service', overview).map((card) => ({
      path: stripOrigin(q('.card__title a', card).getAttribute('href')),
      title: text(q('.card__title', card)),
      category: text(q('.card__service-category', card)),
      description: text(q('.card__text', card)),
      logos: qa('.card__icons img', card).map(image),
    })),
  };
}

// ---------------------------------------------------------------------------------------------
// Node side
// ---------------------------------------------------------------------------------------------

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await worker(items[index], index);
      }
    }),
  );
  return results;
}

const assetsToFetch = new Map(); // asset path (relative to ASSET_DIR) -> source url
const svgFiles = new Map(); // asset path -> markup

/** `/sites/default/files/styles/x/public/a%20b.png?itok=…` -> `files/styles/x/public/a b.png`. */
function assetPath(src) {
  if (src === null || src === undefined) return null;
  const url = new URL(src, ORIGIN);
  let path = decodeURIComponent(url.pathname);
  if (path.startsWith(FILES_PREFIX)) path = `files/${path.slice(FILES_PREFIX.length)}`;
  else if (path.startsWith(THEME_PREFIX)) path = `theme/${path.slice(THEME_PREFIX.length)}`;
  else path = `other${path}`;
  assetsToFetch.set(path, `${ORIGIN}${url.pathname}`);
  return path;
}

/** The old site thickened its hairline icons with CSS (`stroke-width: 4.8px !important`); as a mask the
 * stylesheet doesn't reach them, so the width is baked into the file instead. */
const ICON_STROKE_WIDTH = 4.8;

function registerSvg(rawMarkup) {
  if (!rawMarkup) return null;
  const markup = rawMarkup
    .replace(/stroke-width:\s*[\d.]+/g, `stroke-width: ${ICON_STROKE_WIDTH}`)
    // Most icons carry no width at all (the old stylesheet supplied it), which would render as a hairline.
    .replace(/style="([^"]*stroke:[^"]*)"/g, (match, css) =>
      css.includes('stroke-width') ? match : `style="${css}; stroke-width: ${ICON_STROKE_WIDTH}"`,
    );
  const hash = createHash('sha256').update(markup).digest('hex').slice(0, 10);
  const path = `icons/${hash}.svg`;
  svgFiles.set(path, markup);
  return path;
}

function asImage(image) {
  if (!image) return null;
  return { ...image, src: assetPath(image.src) };
}

/** Rewrites every upload URL inside a rich-text fragment to the portable `asset:` form. */
function portableHtml(html) {
  return html.replace(
    /(src|href)="(?:https:\/\/www\.healthdata\.nl)?\/sites\/default\/files\/([^"?]+)(?:\?[^"]*)?"/g,
    (_, attr, rest) => {
      const decoded = decodeURIComponent(rest.replace(/&amp;/g, '&'));
      assetsToFetch.set(`files/${decoded}`, `${ORIGIN}${FILES_PREFIX}${rest}`);
      return `${attr}="${ASSET_MARKER}files/${rest}"`;
    },
  );
}

function convertBlock(block) {
  switch (block.type) {
    case 'text':
      return { ...block, html: portableHtml(block.html) };
    case 'highlight':
      return { ...block, html: portableHtml(block.html), image: asImage(block.image) };
    case 'expander':
      return {
        ...block,
        items: block.items.map((item) => ({ ...item, html: portableHtml(item.html) })),
      };
    case 'quote':
      return { ...block, image: asImage(block.image) };
    case 'cards':
      return {
        ...block,
        cards: block.cards.map((card) => ({
          ...card,
          image: asImage(card.image),
          html: card.html === null ? null : portableHtml(card.html),
        })),
      };
    case 'two_columns':
      return { ...block, left: block.left.map(convertBlock), right: block.right.map(convertBlock) };
    case 'features':
      return {
        ...block,
        features: block.features.map(({ icon_svg: svg, html, ...rest }) => ({
          ...rest,
          icon: registerSvg(svg),
          html: portableHtml(html),
        })),
      };
    default:
      return block;
  }
}

function convertPage(lang, path, raw) {
  const { coverage, document_title: documentTitle, ...rest } = raw;
  const page = {
    lang,
    path,
    ...rest,
    document_title: documentTitle,
    introduction_html: raw.introduction_html === null ? null : portableHtml(raw.introduction_html),
    body: raw.body.map(convertBlock),
  };
  if (raw.hero) page.hero = asImage(raw.hero);
  if (raw.calls_to_action) {
    page.calls_to_action = raw.calls_to_action.map(({ icon_svg: svg, ...cta }) => ({
      ...cta,
      icon: registerSvg(svg),
    }));
  }
  if (raw.service) {
    page.service = {
      providers: raw.service.providers.map((provider) => ({
        ...provider,
        logo: asImage(provider.logo),
      })),
      properties: raw.service.properties,
    };
  }
  return { page, sourceWords: coverage.source_words };
}

function blocksWords(blocks) {
  const strip = (html) => (html ?? '').replace(/<[^>]+>/g, ' ');
  const words = (value) => strip(value).split(/\s+/).filter(Boolean).length;
  let total = 0;
  for (const block of blocks) {
    total += words(block.html) + words(block.title) + words(block.text);
    for (const item of block.items ?? [])
      total += words(item.html) + words(item.title) + words(item.label);
    for (const card of block.cards ?? [])
      total += words(card.title) + words(card.html) + words(card.link.label);
    for (const feature of block.features ?? [])
      total += words(feature.title) + words(feature.html) + words(feature.link.label);
    total += blocksWords(block.left ?? []) + blocksWords(block.right ?? []);
  }
  return total;
}

const pageWords = (page) => blocksWords(page.body);

/** Everything to write, by path relative to the output directory. Held back until the links
 * between pages have been resolved, because that rewrites them. */
const pending = new Map();

function writeJson(relativePath, value) {
  pending.set(relativePath, value);
}

function flushJson() {
  for (const [relativePath, value] of pending) {
    const file = join(OUTPUT_DIR, relativePath);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  }
}

// ---------------------------------------------------------------------------------------------
// Links between pages
// ---------------------------------------------------------------------------------------------

const isPortalLink = (url) =>
  typeof url === 'string' && url !== '' && !/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(url);
const isUpload = (url) => url.startsWith(FILES_PREFIX);

/** `/a/b/?x=1#y` -> `/a/b`: the part of a link that names a page. */
function pagePathOf(url) {
  const path = url.split(/[?#]/, 1)[0].replace(/\/+$/, '');
  return path === '' ? '/' : path;
}

/** `?x=1#y` of `/a/b?x=1#y`: what has to be put back after a link's page is swapped. */
function suffixOf(url) {
  const at = url.search(/[?#]/);
  return at < 0 ? '' : url.slice(at);
}

/** Applies `rewrite` to every link in a content value: its `url` fields and the `href`s inside
 * rich text. `alternates` are page identities, not links to follow, and stay as they are. */
function rewriteLinks(node, rewrite) {
  if (Array.isArray(node)) return node.map((item) => rewriteLinks(item, rewrite));
  if (node === null || typeof node !== 'object') return node;
  return Object.fromEntries(
    Object.entries(node).map(([key, value]) => {
      if (key === 'alternates') return [key, value];
      if (key === 'url' && typeof value === 'string') return [key, rewrite(value)];
      if (key.endsWith('html') && typeof value === 'string') {
        return [key, value.replace(/href="([^"]*)"/g, (_, href) => `href="${rewrite(href)}"`)];
      }
      return [key, rewriteLinks(value, rewrite)];
    }),
  );
}

/** Every portal link in a content value, as page paths. */
function portalLinksIn(node, found = new Set()) {
  rewriteLinks(node, (url) => {
    if (isPortalLink(url) && !isUpload(url)) found.add(pagePathOf(url));
    return url;
  });
  return found;
}

function fileNameFor(path) {
  return path === '/' ? 'index' : path.replace(/^\//, '').replace(/\//g, '__');
}

async function main() {
  const browser = await chromium.launch();
  const context = await browser.newContext({ javaScriptEnabled: false });
  const request = context.request;
  const parserPages = await Promise.all(
    Array.from({ length: CONCURRENCY }, () => context.newPage()),
  );
  let parserCursor = 0;

  const get = async (path) => {
    for (let attempt = 1; ; attempt++) {
      const response = await request.get(`${ORIGIN}${path}`, { maxRedirects: 0, timeout: 60_000 });
      if (response.ok()) return response.text();
      if (attempt === 3 || (response.status() >= 300 && response.status() < 400)) {
        throw new Error(`${response.status()} for ${path}`);
      }
    }
  };
  /** Parses fetched HTML in a script-free page and runs `fn` against its DOM. */
  const parse = async (html, fn) => {
    const page = parserPages[parserCursor++ % parserPages.length];
    // Pages are used round-robin by at most CONCURRENCY workers, but a page can still be mid-call.
    return page.evaluate(
      ({ source, code, arg }) => {
        document.open();
        document.write(source);
        document.close();
        // eslint-disable-next-line no-new-func -- `code` is this script's own extractor, serialized.
        return new Function(`return (${code})`)()(arg);
      },
      {
        source: html,
        code: fn.toString(),
        arg: { origin: ORIGIN, anchorPrefix: ANCHOR_CLASS_PREFIX },
      },
    );
  };

  console.log('Reading sitemap…');
  const sitemap = await get('/sitemap.xml');
  const entries = [
    ...sitemap.matchAll(/<url><loc>http:\/\/default([^<]*)<\/loc>(.*?)<\/url>/gs),
  ].map((m) => ({
    nl: m[1] || '/',
    en: m[2].match(/hreflang="en" href="http:\/\/default([^"]*)"/)?.[1] ?? null,
  }));
  const targets = entries
    .filter((entry) => entry.nl !== '/home') // an alias that redirects to the front page
    .flatMap((entry) =>
      LANGUAGES.map((lang) => ({ lang, path: entry[lang] ?? null, nlPath: entry.nl })),
    )
    .filter((target) => target.path !== null);
  // The English front page is `/en`, which the sitemap lists as the alternate of `/`.
  console.log(`${targets.length} pages`);

  const alternatesByNl = new Map(entries.map((e) => [e.nl, e.en]));
  const problems = [];

  await mapLimit(targets, CONCURRENCY, async (target) => {
    try {
      const html = await get(target.path);
      const raw = await parse(html, extractPage);
      const { page, sourceWords } = convertPage(target.lang, target.path, raw);
      const unknown = page.body.filter((block) => block.type === 'unknown');
      if (unknown.length > 0)
        problems.push(
          `${target.path}: ${unknown.length} unknown paragraph(s) ${unknown.map((u) => u.paragraph_type)}`,
        );
      const ratio = sourceWords === 0 ? 1 : pageWords(page) / sourceWords;
      if (ratio < 0.85 && page.kind === 'page')
        problems.push(`${target.path}: only ${(ratio * 100).toFixed(0)}% of words captured`);
      writeJson(`pages/${target.lang}/${fileNameFor(target.path)}.json`, page);
    } catch (error) {
      problems.push(`${target.path}: ${error.message}`);
    }
  });

  console.log('Extracting the not-found pages…');
  for (const lang of LANGUAGES) {
    const path = NOT_FOUND_PATH[lang];
    // The CMS answers with a 404 status and a full page; `get` would treat that as a failure.
    const response = await request.get(`${ORIGIN}${path}`, { maxRedirects: 0, timeout: 60_000 });
    const raw = await parse(await response.text(), extractPage);
    // A missing page has no counterpart in the other language, whatever the CMS's 404 template links to.
    writeJson(`not-found/${lang}.json`, { ...convertPage(lang, path, raw).page, alternates: [] });
  }

  console.log('Extracting site chrome…');
  for (const lang of LANGUAGES) {
    const homePath = lang === 'nl' ? '/' : '/en';
    const chrome = await parse(await get(homePath), extractChrome);
    const services = await parse(
      await get(lang === 'nl' ? '/services' : '/en/services'),
      extractServices,
    );
    const { icon_svg: _unused, ...search } = chrome.search;
    writeJson(`site/${lang}.json`, {
      lang,
      site_name: chrome.site_name,
      brand: {
        logo: assetPath(chrome.brand.logo),
        footer_logo: assetPath(chrome.brand.footer_logo),
        alt: chrome.brand.alt,
      },
      entries: {
        current_label: chrome.entries.current_label,
        items: chrome.entries.items.map(({ icon_svg: svg, ...item }) => ({
          ...item,
          icon: registerSvg(svg),
        })),
      },
      service_desk: (({ icon_svg: svg, ...item }) => ({ ...item, icon: registerSvg(svg) }))(
        chrome.service_desk,
      ),
      languages: chrome.languages,
      language_current: {
        code: chrome.language_current.code,
        label: chrome.language_current.label,
        icon: registerSvg(chrome.language_current.icon_svg),
        aria_label: chrome.language_current.arialabel,
      },
      login: {
        label: chrome.login.label,
        logout_label: LOGOUT_LABEL[lang],
        icon: registerSvg(chrome.login.icon_svg),
      },
      nav: chrome.nav,
      search,
      footer: {
        info_html: portableHtml(chrome.footer.info_html),
        logos: chrome.footer.logos.map((logo) => ({
          src: logo.src ? assetPath(logo.src) : registerSvg(logo.svg),
          alt: logo.alt,
        })),
        primary: chrome.footer.primary,
        secondary: chrome.footer.secondary,
        social: chrome.footer.social.map(({ icon_svg: svg, ...item }) => ({
          ...item,
          icon: registerSvg(svg),
        })),
        // `#editCookieSettings` opens the old site's cookie banner, which the portal doesn't have.
        legal: chrome.footer.legal.filter((link) => !link.url.startsWith('#')),
      },
      labels: {
        ...chrome.labels,
        filter_toggle: services.filter_toggle,
        breadcrumb: await parse(
          await get(lang === 'nl' ? '/over-het-portaal' : alternatesByNl.get('/over-het-portaal')),
          extractBreadcrumbLabel,
        ),
        results_unit: services.results_text.replace(/^\d+\s*/, ''),
      },
    });

    // Service facets and membership: one filtered crawl per facet value (all of its result pages).
    const pagesFor = async (query) => {
      const cards = [];
      const base = lang === 'nl' ? '/services' : '/en/services';
      const separator = query ? '&' : '';
      // Pages are not always full (the site drops some entries after paging), so only an empty page
      // is the end.
      for (let index = 0; index < MAX_RESULT_PAGES; index++) {
        const result = await parse(
          await get(`${base}?${query}${separator}page=${index}`),
          extractServices,
        );
        if (result.cards.length === 0) {
          break;
        }
        cards.push(...result.cards);
      }
      return cards;
    };
    /** The site's paged results are not in a stable order between requests, so one pass can miss a
     * service. A pass is complete when it has as many rows as the count the site itself shows; its
     * rows can repeat a service (the site's index lists a few twice), and the portal counts each
     * service once. Union passes until one is complete, and say so if none ever is. */
    const collect = async (query, expectedRows, label) => {
      const seen = new Map();
      let complete = false;
      for (let attempt = 1; attempt <= MAX_COLLECT_ATTEMPTS && !complete; attempt++) {
        const rows = await pagesFor(query);
        for (const card of rows) seen.set(card.path, card);
        complete = rows.length === expectedRows;
      }
      if (!complete) {
        problems.push(
          `${lang} ${label}: the site lists ${expectedRows} rows but no pass reached that many`,
        );
      }
      return [...seen.values()];
    };
    const allCards = await collect(
      '',
      Number(services.results_text.match(/\d+/)[0]),
      'all services',
    );
    const facets = services.facets.filter(
      (facet) => SERVICE_FACETS.includes(facet.id) && facet.values.length > 0,
    );
    const membership = new Map(allCards.map((card) => [card.path, {}]));
    for (const facet of facets) {
      for (const value of facet.values) {
        const cards = await collect(
          `f%5B0%5D=${facet.id}%3A${value.id}`,
          value.count,
          `${facet.id}:${value.label}`,
        );
        for (const card of cards) {
          const entry = membership.get(card.path);
          if (entry) (entry[facet.id] ??= []).push(value.id);
        }
      }
    }
    writeJson(`services/${lang}.json`, {
      lang,
      heading: services.heading,
      filter_toggle_icon: registerSvg(services.filter_toggle_icon_svg),
      search: services.search,
      pager_label: services.pager_label,
      facets: facets.map((facet) => ({
        id: facet.id,
        label: facet.label,
        values: facet.values.map(({ id, label }) => ({ id, label })),
      })),
      services: allCards.map((card) => ({
        path: card.path,
        title: card.title,
        category: card.category,
        description: card.description,
        logos: card.logos.map(asImage),
        facets: membership.get(card.path),
      })),
    });
    console.log(`${lang}: ${allCards.length} services, ${facets.length} facets`);
  }

  console.log('Resolving links between pages…');
  const crawledPaths = () =>
    new Set(
      [...pending].filter(([file]) => file.startsWith('pages/')).map(([, page]) => page.path),
    );
  /** Old addresses (renamed pages, `/node/12`) mapped to where the old site sends them. */
  const aliases = new Map();
  const checked = new Set();
  for (let round = 1; round <= MAX_DISCOVERY_ROUNDS; round++) {
    const known = crawledPaths();
    const unresolved = [...portalLinksIn([...pending.values()])].filter(
      (path) => !known.has(path) && !checked.has(path),
    );
    if (unresolved.length === 0) break;
    await mapLimit(unresolved, CONCURRENCY, async (path) => {
      checked.add(path);
      // Unlike `get`, this follows redirects: where the old site sends a link is the answer.
      const response = await request.get(`${ORIGIN}${path}`, { timeout: 60_000 });
      if (!response.ok()) return;
      const final = pagePathOf(new URL(response.url()).pathname);
      if (final !== path) aliases.set(path, final);
      if (known.has(final)) return;
      // A page that exists but isn't in the sitemap: crawl it too.
      try {
        const raw = await parse(await response.text(), extractPage);
        // Generated listings (the sitemap page) have the page chrome but no title or content.
        if (raw.title === '') throw new Error('not a content page');
        const lang = final === '/en' || final.startsWith('/en/') ? 'en' : 'nl';
        writeJson(`pages/${lang}/${fileNameFor(final)}.json`, convertPage(lang, final, raw).page);
        known.add(final);
      } catch {
        // Not a CMS page (the old site's generated sitemap page, say): left as a link to nowhere.
      }
    });
  }
  const crawled = crawledPaths();
  const rewrite = (url) => {
    if (isPortalLink(url) && isUpload(url)) {
      // An upload linked as a plain URL: mirror it and point at the asset route like the rest.
      const [rest] = url.slice(FILES_PREFIX.length).split(/[?#]/, 1);
      assetsToFetch.set(`files/${decodeURIComponent(rest)}`, `${ORIGIN}${FILES_PREFIX}${rest}`);
      return `${ASSET_MARKER}files/${rest}`;
    }
    if (!isPortalLink(url) || crawled.has(pagePathOf(url))) return url;
    const target = aliases.get(pagePathOf(url));
    return target ? `${target}${suffixOf(url)}` : url;
  };
  for (const [file, value] of pending) pending.set(file, rewriteLinks(value, rewrite));
  // A footer link to a page the portal doesn't have would be a dead link on every page.
  for (const [file, site] of pending) {
    if (!file.startsWith('site/')) continue;
    site.footer.legal = site.footer.legal.filter((link) => {
      const keep = !isPortalLink(link.url) || crawled.has(pagePathOf(link.url));
      if (!keep) console.log(`  footer link left out (no such page on the portal): ${link.url}`);
      return keep;
    });
  }
  const dead = [...portalLinksIn([...pending.values()])].filter(
    (path) => !crawled.has(path) && !isUpload(path),
  );
  console.log(
    `  ${aliases.size} aliases resolved, ${dead.length} link target(s) left without a page`,
  );
  for (const path of dead) problems.push(`link to ${path}: no such page on the old site either`);

  await browser.close();

  console.log(`Writing ${svgFiles.size} icons and downloading ${assetsToFetch.size} assets…`);
  for (const [path, markup] of svgFiles) {
    const file = join(ASSET_DIR, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      markup.includes('xmlns=')
        ? markup
        : markup.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"'),
    );
  }
  await mapLimit([...assetsToFetch], CONCURRENCY, async ([path, url]) => {
    const file = join(ASSET_DIR, path);
    if (existsSync(file)) return;
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${response.status}`);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      problems.push(`asset ${url}: ${error.message}`);
    }
  });

  flushJson();

  // The repo's format check covers the content, so write it the way Prettier would.
  execFileSync(
    'pnpm',
    ['exec', 'prettier', '--write', '--log-level', 'warn', `${OUTPUT_DIR}/**/*.json`],
    { stdio: 'inherit' },
  );

  console.log(
    problems.length === 0
      ? 'Done, no problems.'
      : `Done with ${problems.length} problem(s):\n${problems.join('\n')}`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
