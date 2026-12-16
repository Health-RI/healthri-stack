#!/usr/bin/env node
// Fails when a page in docs/ is missing from the `nav` of mkdocs.yml, or the nav names a page
// that does not exist.
//
// Zensical, which builds the docs site, builds a page that the nav leaves out without a word: the
// page exists but no menu leads to it. MkDocs could warn about that (`validation.nav`), Zensical
// cannot yet, so this check stands in for it. Run through the `docs` project's `check-nav` target,
// which its `build` depends on:
//
//   node scripts/check-docs-nav.mjs
//
// Every nav entry ends in `.md` (a page) or is a section title holding entries, so the pages are
// read from the nav as every `<path>.md` in it, without a YAML parser.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const CONFIG = 'mkdocs.yml';
const DOCS_DIR = 'docs';
// The docs toolchain's virtualenv lives in docs/ too, and holds Markdown files of its packages.
const SKIPPED_DIRS = new Set(['.venv']);

/** The page paths the nav lists: the `nav:` block runs until the next top-level key. */
function navPages() {
  const lines = readFileSync(CONFIG, 'utf8').split('\n');
  const start = lines.indexOf('nav:');
  if (start === -1) throw new Error(`${CONFIG} has no top-level nav:`);
  const pages = new Set();
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line) && !line.startsWith('#')) break;
    // A comment in the nav can name a file too (README.md), without listing it as a page.
    if (line.trim().startsWith('#')) continue;
    for (const [path] of line.matchAll(/[\w./-]+\.md\b/g)) pages.add(path);
  }
  return pages;
}

function* markdownFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED_DIRS.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* markdownFiles(path);
    else if (entry.name.endsWith('.md')) yield relative(DOCS_DIR, path);
  }
}

const listed = navPages();
const existing = new Set(markdownFiles(DOCS_DIR));
const unlisted = [...existing].filter((page) => !listed.has(page)).sort();
const missing = [...listed].filter((page) => !existing.has(page)).sort();

for (const page of unlisted) console.error(`docs/${page} is not in the nav of ${CONFIG}`);
for (const page of missing)
  console.error(`${CONFIG} lists ${page}, but docs/${page} does not exist`);
if (unlisted.length > 0 || missing.length > 0) process.exit(1);
console.log(`All ${existing.size} pages in docs/ are in the nav of ${CONFIG}.`);
