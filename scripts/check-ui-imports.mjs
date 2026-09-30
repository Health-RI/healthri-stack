#!/usr/bin/env node
// Fails when a component template uses an `@health-ri/ui` primitive (`uiButton`,
// `<ui-dropdown>`, ...) without that component listing the primitive in its `imports`.
//
// Angular doesn't catch this: an attribute it doesn't recognize on a native element is just an
// attribute, so a missing `Button` import compiles fine and silently renders an unstyled browser
// button (it did, once: the search builder's "Remove" button). Run per app through its
// `ui-imports` Nx target, which that app's `lint` target depends on:
//
//   node scripts/check-ui-imports.mjs apps/<name>-client/src/app
//
// The primitives aren't listed here: they're read from `@health-ri/ui`'s own public exports and
// each one's `selector`, so a new primitive is covered the moment it's exported.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

const UI_SRC = 'packages/ui/src';

/** Maps each exported primitive's template marker (attribute or element name) to its class. */
function uiPrimitives() {
  const index = readFileSync(join(UI_SRC, 'index.ts'), 'utf8');
  const markers = new Map();
  for (const [, className, path] of index.matchAll(/^export \{ (\w+) \} from '(.+)';$/gm)) {
    const source = readFileSync(join(UI_SRC, `${path}.ts`), 'utf8');
    const selector = source.match(/selector:\s*'([^']+)'/)?.[1];
    if (!selector) continue;
    for (const [, attribute] of selector.matchAll(/\[(\w+)\]/g)) markers.set(attribute, className);
    // An element selector (`ui-dropdown`) has no brackets and no leading tag name to strip.
    if (!selector.includes('[')) markers.set(selector, className);
  }
  return markers;
}

function* templates(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* templates(path);
    else if (entry.name.endsWith('.html') && !entry.name.endsWith('.spec.host.html')) yield path;
  }
}

const appDir = process.argv[2];
if (!appDir || !existsSync(appDir)) {
  console.error('usage: node scripts/check-ui-imports.mjs <app source dir>');
  process.exit(2);
}

const markers = uiPrimitives();
const problems = [];
for (const template of templates(appDir)) {
  const component = template.replace(/\.html$/, '.ts');
  if (!existsSync(component)) continue;
  const html = readFileSync(template, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const imports = readFileSync(component, 'utf8').match(/imports:\s*\[([^\]]*)\]/)?.[1] ?? '';
  const imported = new Set(imports.match(/\w+/g) ?? []);
  for (const [marker, className] of markers) {
    // An attribute (`<button uiButton`) or an element (`<ui-dropdown`) inside a tag.
    const used = new RegExp(`<(?:${marker}\\b|[a-z][\\w-]*\\b[^>]*\\s${marker}\\b)`).test(html);
    if (used && !imported.has(className)) {
      problems.push(`${relative('.', component)}: uses ${marker} but doesn't import ${className}`);
    }
  }
}

if (problems.length > 0) {
  console.error(
    `@health-ri/ui primitives used without being imported (they'd render unstyled):\n  ${problems.join('\n  ')}`,
  );
  process.exit(1);
}
console.log(
  `${relative('.', dirname(join(appDir, 'x')))}: every @health-ri/ui primitive in a template is imported.`,
);
