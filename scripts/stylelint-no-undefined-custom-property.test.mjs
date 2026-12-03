// Tests for the `health-ri/no-undefined-custom-property` stylelint rule. Each test lints a small
// SCSS file inside a throwaway workspace (a theme token file, one app with its own
// `_app-tokens.scss`, one library without), so they check the rule, not the real theme's contents.
// Run with `pnpm nx test health-ri-theme` (or `node --test` on this file).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import stylelint from 'stylelint';

import { ruleName } from './stylelint-no-undefined-custom-property.mjs';

const PLUGIN = fileURLToPath(
  new URL('./stylelint-no-undefined-custom-property.mjs', import.meta.url),
);
const THEME_TOKENS = 'theme/_tokens.scss';
const APP_DIR = 'apps/demo-client/src';
const LIB_DIR = 'packages/demo-lib/src';

let workspace;
let originalCwd;

function write(relative, contents) {
  const file = path.join(workspace, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
  return file;
}

/** Lints `code` as if it were the file at `relative`; returns the rule's warnings' texts. */
async function lint(relative, code) {
  const file = write(relative, code);
  const { results } = await stylelint.lint({
    files: [file],
    config: {
      customSyntax: 'postcss-scss',
      plugins: [PLUGIN],
      rules: { [ruleName]: [true, { tokenFiles: [THEME_TOKENS] }] },
    },
  });
  const [result] = results;
  assert.deepEqual(result.invalidOptionWarnings, []);
  return result.warnings.filter((warning) => warning.rule === ruleName).map((w) => w.text);
}

describe(ruleName, () => {
  before(() => {
    originalCwd = process.cwd();
    // realpath: on macOS the temp directory is a symlink, and the working directory is reported
    // resolved, so an unresolved path would never be "under" it.
    workspace = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'stylelint-custom-property-')),
    );
    // The rule resolves token files and stops looking for `_app-tokens.scss` at the working
    // directory, as it does at the real workspace root.
    process.chdir(workspace);
    write(THEME_TOKENS, ':root {\n  --color-link: blue;\n  --radius-md: 4px;\n}\n');
    write(`${APP_DIR}/_app-tokens.scss`, ':root {\n  --color-heading: navy;\n}\n');
  });

  after(() => {
    process.chdir(originalCwd);
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  it('accepts a theme token', async () => {
    assert.deepEqual(await lint(`${LIB_DIR}/a.scss`, '.a { color: var(--color-link); }\n'), []);
  });

  it('rejects a token the theme never defined, the black-border bug', async () => {
    const warnings = await lint(
      `${LIB_DIR}/b.scss`,
      '.b { border-color: var(--color-success); }\n',
    );
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /Unknown token "--color-success"/);
  });

  it('rejects a misspelt token even when it has a fallback', async () => {
    const warnings = await lint(
      `${LIB_DIR}/c.scss`,
      '.c { color: var(--color-lnik, var(--color-link)); }\n',
    );
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /--color-lnik/);
  });

  it("accepts an app's own token inside that app", async () => {
    const warnings = await lint(
      `${APP_DIR}/app/page/page.scss`,
      '.page { color: var(--color-heading); }\n',
    );
    assert.deepEqual(warnings, []);
  });

  it("rejects an app's token outside that app", async () => {
    const warnings = await lint(`${LIB_DIR}/d.scss`, '.d { color: var(--color-heading); }\n');
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /--color-heading/);
  });

  it('accepts a property the file declares itself', async () => {
    const code = '.e {\n  --e-width: 10rem;\n\n  inline-size: var(--e-width);\n}\n';
    assert.deepEqual(await lint(`${LIB_DIR}/e.scss`, code), []);
  });

  it('accepts a property declared in a local partial the file uses', async () => {
    write(`${LIB_DIR}/shared/_tones.scss`, '@mixin tone {\n  --tone: var(--color-link);\n}\n');
    const code =
      "@use '../shared/tones';\n\n.f {\n  @include tones.tone;\n\n  color: var(--tone);\n}\n";
    assert.deepEqual(await lint(`${LIB_DIR}/f/f.scss`, code), []);
  });

  it('rejects a runtime-set property read without a fallback', async () => {
    const warnings = await lint(`${LIB_DIR}/g.scss`, '.g { inline-size: var(--g-share); }\n');
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /Undefined custom property "--g-share".*fallback/);
  });

  it('accepts a runtime-set property read with a fallback', async () => {
    const warnings = await lint(`${LIB_DIR}/h.scss`, '.h { inline-size: var(--h-share, 0%); }\n');
    assert.deepEqual(warnings, []);
  });
});
