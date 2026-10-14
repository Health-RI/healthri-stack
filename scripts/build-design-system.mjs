#!/usr/bin/env node
// Generates the Health-RI design system (the claude.ai "Design System" artifact) from this
// repository: deterministic, no AI. Same commit in, byte-identical files out.
//
//   pnpm nx run health-ri-theme:design-system     # writes dist/design-system/project/
//
// Values come only from code: every token from packages/health-ri-theme/src/_tokens.scss
// (compiled with Sass, so the dark-palette mixin is resolved exactly as the apps get it) and
// _breakpoints.scss, and bundle.css from the theme's partials plus the two component stylesheets
// whose look the previews show. Prose comes only from packages/health-ri-theme/design-system/:
// the brand book, each component's guidelines and static preview, and token-notes.json's usage
// note per token. The build fails rather than guessing when the two drift apart: a token with no
// note, a note for a token that no longer exists, or a custom property this script has no family
// for.
//
// Publishing the output to the artifact is a separate step (see the theme package's README):
// the Artifact tool only exists inside a Claude session, and the artifact's own index file
// (design-system.json) is never generated here.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as sass from 'sass';

const THEME = 'packages/health-ri-theme';
const THEME_SRC = join(THEME, 'src');
const DOCS = join(THEME, 'design-system');
const OUT = 'dist/design-system/project';
const REPO = 'TimVanMourik/healthri-stack';

/** Stylesheets compiled into bundle.css after the theme's own partials, in this order. */
const COMPONENT_STYLES = [
  'packages/ui/src/lib/dropdown/dropdown.scss',
  'apps/fair-data-point-client/src/app/layout/header/header.scss',
  join(DOCS, 'preview-scoping.scss'),
];

const THEMES = [
  { id: 'light', name: 'Light' },
  { id: 'dark', name: 'Dark' },
];

/** Names the drift and stops: a half-built design system is worse than none. */
function fail(message) {
  console.error(`build-design-system: ${message}`);
  process.exit(1);
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

/** `--name: value;` declarations of the first rule whose selector matches, in source order. */
function declarations(css, selector) {
  const block = css.match(new RegExp(`(?:^|\\n)${selector}\\s*\\{([^}]*)\\}`))?.[1];
  if (block === undefined) fail(`no ${selector} block in compiled _tokens.scss`);
  const result = new Map();
  for (const [, name, value] of block.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    result.set(name, value.trim());
  }
  return result;
}

/** Inlines `var(--x)` from the same theme, for the families whose values can't be aliases. */
function resolveVars(value, palette, fallback) {
  return value.replace(/var\(--([\w-]+)\)/g, (_, name) => {
    const resolved = palette.get(name) ?? fallback.get(name);
    if (resolved === undefined) fail(`var(--${name}) refers to an undeclared token`);
    return resolveVars(resolved, palette, fallback);
  });
}

function readTokens() {
  const css = sass.compile(join(THEME_SRC, '_tokens.scss'), { style: 'expanded' }).css;
  const light = declarations(css, ':root');
  const dark = declarations(css, ':root\\[data-theme=["\']?dark["\']?\\]');
  for (const name of dark.keys()) {
    if (!light.has(name)) fail(`--${name} is only declared in the dark palette`);
  }
  return { light, dark };
}

function readBreakpoints() {
  const scss = readFileSync(join(THEME_SRC, '_breakpoints.scss'), 'utf8');
  return [...scss.matchAll(/^\$([\w-]+):\s*([^;]+);/gm)].map(([, name, value]) => ({
    name: `breakpoint-${name}`,
    value: value.trim(),
  }));
}

function buildTokens(notes) {
  const { light, dark } = readTokens();
  const usage = (name) => {
    const note = notes.tokens[name];
    if (!note) fail(`token ${name} has no usage note in ${DOCS}/token-notes.json`);
    return note;
  };
  const alias = (value) => value.replace(/^var\(--([\w-]+)\)$/, '{$1}');

  const families = {
    color: [],
    radius: [],
    shadow: [],
    fontSize: [],
    lineHeight: [],
    fontWeight: [],
  };
  const fontFamilies = {};
  for (const [name, value] of light) {
    const darkValue = dark.get(name);
    if (name.startsWith('color-')) {
      const v =
        darkValue === undefined ? alias(value) : { light: alias(value), dark: alias(darkValue) };
      families.color.push({ name, value: v, usage: usage(name) });
    } else if (name.startsWith('shadow-')) {
      // Shadows can't alias, so a composed one (shadow-focus) is resolved per theme.
      const lightValue = resolveVars(value, light, light);
      const darkResolved = resolveVars(darkValue ?? value, dark, light);
      const v =
        lightValue === darkResolved ? lightValue : { light: lightValue, dark: darkResolved };
      families.shadow.push({ name, value: v, usage: usage(name) });
    } else if (darkValue !== undefined) {
      fail(`--${name} has a dark value, but only colors and shadows are themed`);
    } else if (name.startsWith('font-family-')) {
      fontFamilies[name] = value;
    } else if (name.startsWith('font-size-')) {
      families.fontSize.push({ name, value, usage: usage(name) });
    } else if (name.startsWith('line-height-')) {
      families.lineHeight.push({ name, value, usage: usage(name) });
    } else if (name.startsWith('font-weight-')) {
      families.fontWeight.push({ name, value, usage: usage(name) });
    } else if (name.startsWith('radius-')) {
      families.radius.push({ name, value, usage: usage(name) });
    } else {
      fail(`--${name} matches no token family; teach scripts/build-design-system.mjs about it`);
    }
  }
  const breakpoints = readBreakpoints().map((t) => ({ ...t, usage: usage(t.name) }));

  const declared = new Set([...light.keys(), ...breakpoints.map((t) => t.name)]);
  for (const name of Object.keys(notes.tokens)) {
    if (!declared.has(name))
      fail(`token-notes.json has a note for ${name}, which no longer exists`);
  }

  const step = (key) => {
    const fontSize = light.get(`font-size-${key}`);
    const lineHeight = light.get(`line-height-${key}`);
    if (!fontSize || !lineHeight)
      fail(`type step ${key} needs both font-size-${key} and line-height-${key}`);
    return { fontSize, lineHeight: Number(lineHeight) };
  };
  const weight = (name) => {
    if (!name) return 400;
    const value = light.get(name);
    if (!value) fail(`type style weight ${name} is not a token`);
    return Number(value);
  };
  const family = (name) => {
    if (!(name in fontFamilies)) fail(`type style family ${name} is not a token`);
    return name.replace(/^font-/, '');
  };
  const steps = families.fontSize.map((t) => t.name.replace(/^font-size-/, ''));
  const groups = [
    {
      name: 'Text',
      family: family('font-family-base'),
      styles: steps.map((key) => ({
        name: `text-${key}`,
        ...step(key),
        fontWeight: 400,
        usage: usage(`font-size-${key}`),
        sample: notes.textSample,
      })),
    },
    ...notes.typeStyles.map((group) => ({
      name: group.group,
      family: family(group.family),
      styles: group.styles.map((s) => ({
        name: s.name,
        ...step(s.step),
        fontWeight: weight(s.weight),
        usage: s.usage,
        sample: s.sample,
      })),
    })),
  ];

  const withNote = (key, tokens) =>
    notes.familyNotes[key] ? { note: notes.familyNotes[key], tokens } : { tokens };
  return {
    name: 'Health-RI',
    version: 1,
    meta: {
      source: 'github',
      repo: REPO,
      ref: git('rev-parse', '--short', 'HEAD'),
      package: THEME,
      paths: {
        tokens: [join(THEME_SRC, '_tokens.scss'), join(THEME_SRC, '_breakpoints.scss')],
        docs: [DOCS],
      },
      components: notes.components,
      synced: git('log', '-1', '--format=%cs'),
    },
    color: { themes: THEMES, tokens: families.color },
    type: {
      fonts: [],
      families: Object.fromEntries(
        Object.entries(fontFamilies).map(([name, value]) => [name.replace(/^font-/, ''), value]),
      ),
      groups,
    },
    radius: { tokens: families.radius },
    shadow: { tokens: families.shadow },
    fontSize: withNote('fontSize', families.fontSize),
    lineHeight: withNote('lineHeight', families.lineHeight),
    fontWeight: withNote('fontWeight', families.fontWeight),
    breakpoint: withNote('breakpoint', breakpoints),
  };
}

function buildBundleCss() {
  // The theme's own entry point minus _tokens: tokens.css (generated by the artifact page from
  // tokens.json) declares the custom properties, so they must not be declared twice.
  const entry = readFileSync(join(THEME_SRC, 'health-ri-theme.scss'), 'utf8');
  const partials = [...entry.matchAll(/^@forward '([\w-]+)';$/gm)]
    .map(([, name]) => name)
    .filter((name) => name !== 'tokens');
  const theme = sass.compileString(partials.map((name) => `@use '${name}';`).join('\n'), {
    loadPaths: [THEME_SRC],
    style: 'expanded',
  }).css;
  const components = COMPONENT_STYLES.map(
    (path) => `/* ${path} */\n${sass.compile(path, { style: 'expanded' }).css}`,
  );
  return (
    [
      `/* Health-RI component styles, generated by scripts/build-design-system.mjs. */`,
      `/* ${THEME_SRC}: ${partials.join(', ')} */\n${theme}`,
      ...components,
    ].join('\n\n') + '\n'
  );
}

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else yield path;
  }
}

const notes = JSON.parse(readFileSync(join(DOCS, 'token-notes.json'), 'utf8'));
const tokens = buildTokens(notes);
const bundleCss = buildBundleCss();

rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'components'), { recursive: true });
cpSync(join(DOCS, 'README.md'), join(OUT, 'README.md'));
cpSync(join(DOCS, 'components'), join(OUT, 'components'), { recursive: true });
writeFileSync(join(OUT, 'tokens.json'), `${JSON.stringify(tokens, null, 2)}\n`);
writeFileSync(join(OUT, 'components', 'bundle.css'), bundleCss);

const written = [...files(OUT)].map((path) => relative('dist/design-system', path));
console.log(`build-design-system: ${written.length} files in ${OUT} (from ${tokens.meta.ref})`);
