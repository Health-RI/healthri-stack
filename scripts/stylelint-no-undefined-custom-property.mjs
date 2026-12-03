// A stylelint rule: every `var(--name)` in a SCSS file must read a custom property that is
// actually defined somewhere this file can see. A browser silently renders an undefined `var()`
// as the property's initial value (`border-color: var(--color-success)`, a token the theme never
// had, is a black border), and no built-in stylelint rule knows the theme's tokens, so a typo or
// a token that was never added to the theme otherwise ships unnoticed.
//
// A name counts as defined when it is declared (`--name: ...`) in one of:
//
// 1. the theme's token files (the `tokenFiles` option, relative to the working directory);
// 2. the nearest `_app-tokens.scss` in the linted file's own directory or any ancestor, which is
//    where an app keeps the tokens only it needs (see stylelint.config.mjs) - found by walking up,
//    so no app has to be named here;
// 3. the linted file itself, or a local partial it pulls in with a relative `@use`/`@forward`/
//    `@import` (followed recursively), e.g. a mixin that sets `--maturity-color` per modifier.
//
// A component may also expose a custom property as its own API, set by a consumer or by a
// `[style.--x]` binding at runtime (`--drawer-inset`, `--ui-side-nav-width`). Such a read must
// carry a fallback, `var(--drawer-inset, 0rem)`, so it renders correctly when nothing sets it -
// unless its name is in a token namespace. The token namespaces are the first word of every name
// the token files define (`color`, `font`, `line`, ...), derived rather than listed, and a name
// in one must be defined even with a fallback: `var(--color-sucess, green)` is still a typo.

import fs from 'node:fs';
import path from 'node:path';

import postcssScss from 'postcss-scss';
import valueParser from 'postcss-value-parser';
import stylelint from 'stylelint';

const {
  createPlugin,
  utils: { report, ruleMessages, validateOptions },
} = stylelint;

export const ruleName = 'health-ri/no-undefined-custom-property';

export const messages = ruleMessages(ruleName, {
  undefinedToken: (name) =>
    `Unknown token "${name}": it is in a theme token namespace but no token file, _app-tokens.scss or this file defines it`,
  undefinedProperty: (name) =>
    `Undefined custom property "${name}": define it in this file, or read it with a fallback (var(${name}, ...)) if it is set at runtime`,
});

const APP_TOKENS_FILE = '_app-tokens.scss';
const CUSTOM_PROPERTY_PREFIX = '--';
const SCSS_EXTENSION = '.scss';
const MODULE_AT_RULES = new Set(['use', 'forward', 'import']);

/** The custom property names a parsed root declares, anywhere in it. */
function declaredIn(root) {
  const names = new Set();
  root.walkDecls((decl) => {
    if (decl.prop.startsWith(CUSTOM_PROPERTY_PREFIX)) names.add(decl.prop);
  });
  return names;
}

/** Parses a SCSS file from disk; `undefined` if it does not exist. */
function parseFile(file) {
  if (!fs.existsSync(file)) return undefined;
  return postcssScss.parse(fs.readFileSync(file, 'utf8'), { from: file });
}

/**
 * The file a relative Sass module URL (`./maturity-colors`, `../x/y`) points at, trying Sass's
 * partial (`_name.scss`) and plain (`name.scss`) spellings. Bare URLs (`breakpoints`, a package)
 * resolve through the build's load paths, not relative to the file, and are not followed: they
 * are shared modules, whose tokens belong in the token files anyway.
 */
function resolveModule(fromFile, url) {
  if (!url.startsWith('.')) return undefined;
  const target = path.resolve(path.dirname(fromFile), url);
  const dir = path.dirname(target);
  const base = path.basename(target, SCSS_EXTENSION);
  return [`_${base}${SCSS_EXTENSION}`, `${base}${SCSS_EXTENSION}`]
    .map((name) => path.join(dir, name))
    .find((candidate) => fs.existsSync(candidate));
}

/** Declarations in `root` plus every local partial it pulls in, recursively. */
function declaredWithPartials(root, file, seen = new Set([file])) {
  const names = declaredIn(root);
  root.walkAtRules((atRule) => {
    if (!MODULE_AT_RULES.has(atRule.name)) return;
    const url = /^['"]([^'"]+)['"]/.exec(atRule.params.trim())?.[1];
    const partial = url && resolveModule(file, url);
    if (!partial || seen.has(partial)) return;
    seen.add(partial);
    const partialRoot = parseFile(partial);
    if (partialRoot) {
      for (const name of declaredWithPartials(partialRoot, partial, seen)) names.add(name);
    }
  });
  return names;
}

/** The nearest `_app-tokens.scss` at or above `dir`, stopping at the working directory. */
function nearestAppTokens(dir, stopAt) {
  for (let current = dir; current.startsWith(stopAt); current = path.dirname(current)) {
    const candidate = path.join(current, APP_TOKENS_FILE);
    if (fs.existsSync(candidate)) return candidate;
    if (current === path.dirname(current)) break;
  }
  return undefined;
}

/** `--color-link` -> `color`. */
function namespaceOf(name) {
  return name.slice(CUSTOM_PROPERTY_PREFIX.length).split('-')[0];
}

// Token files change rarely and are read once per linted file otherwise; cache by path and
// modification time so a watch run still sees an edit.
const tokenCache = new Map();
function tokensOf(file) {
  const mtime = fs.statSync(file).mtimeMs;
  const cached = tokenCache.get(file);
  if (cached?.mtime === mtime) return cached.names;
  const names = declaredIn(parseFile(file));
  tokenCache.set(file, { mtime, names });
  return names;
}

/** Each `var()` read in a declaration value: its name and whether it has a fallback. */
function varReads(value) {
  const reads = [];
  valueParser(value).walk((node) => {
    if (node.type !== 'function' || node.value.toLowerCase() !== 'var') return;
    const [first, ...rest] = node.nodes;
    if (first?.type === 'word' && first.value.startsWith(CUSTOM_PROPERTY_PREFIX)) {
      reads.push({
        name: first.value,
        hasFallback: rest.some((n) => n.type === 'div' && n.value === ','),
        index: first.sourceIndex,
      });
    }
  });
  return reads;
}

/** @param {boolean} enabled @param {{ tokenFiles: string[] }} options */
const ruleFunction = (enabled, options) => (root, result) => {
  const valid = validateOptions(
    result,
    ruleName,
    { actual: enabled, possible: [true] },
    {
      actual: options,
      possible: { tokenFiles: [(file) => typeof file === 'string'] },
    },
  );
  if (!valid) return;

  const file = root.source?.input.file;
  if (!file) return;
  const cwd = process.cwd();

  const tokenFiles = options.tokenFiles.map((tokenFile) => path.resolve(cwd, tokenFile));
  const appTokens = nearestAppTokens(path.dirname(file), cwd);
  const tokens = new Set();
  for (const tokenFile of appTokens ? [...tokenFiles, appTokens] : tokenFiles) {
    for (const name of tokensOf(tokenFile)) tokens.add(name);
  }
  const namespaces = new Set([...tokens].map(namespaceOf));
  const local = declaredWithPartials(root, file);

  root.walkDecls((decl) => {
    for (const read of varReads(decl.value)) {
      if (tokens.has(read.name) || local.has(read.name)) continue;
      const isToken = namespaces.has(namespaceOf(read.name));
      if (read.hasFallback && !isToken) continue;
      const index = decl.prop.length + (decl.raws.between?.length ?? 0) + read.index;
      report({
        result,
        ruleName,
        node: decl,
        index,
        endIndex: index + read.name.length,
        message: isToken
          ? messages.undefinedToken(read.name)
          : messages.undefinedProperty(read.name),
      });
    }
  });
};

ruleFunction.ruleName = ruleName;
ruleFunction.messages = messages;

export default createPlugin(ruleName, ruleFunction);
