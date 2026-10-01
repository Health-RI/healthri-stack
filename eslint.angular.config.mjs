// Shared strict Angular ruleset for every apps/*-client project. See the
// `angular-keycloak-app` skill and CLAUDE.md's engineering philosophy section.
//
// Exported as a function rather than a plain config array: the selector prefix is inherently
// per-app (see AGENTS.md's "Configuration scoping" note), so this file must never hardcode a
// shared list that accumulates every app's prefix — each apps/*-client project's own
// eslint.config.mjs calls this with its own prefix instead, e.g. `angularConfig({ prefix: 'fdp' })`
// for fair-data-point-client, `angularConfig({ prefix: 'fc' })` for federated-catalog-client. Takes an
// options object, not a positional argument, so a second option can be added later without
// disturbing every call site's argument order.
/**
 * @typedef {object} AngularConfigOptions
 * @property {string} prefix - The selector prefix this app's components/directives must use
 *   (e.g. 'fdp' for fair-data-point-client). Required, not defaulted — every apps/*-client
 *   project must choose its own; see AGENTS.md's "Configuration scoping" note for why this
 *   isn't a shared allowlist.
 */

/**
 * @param {AngularConfigOptions} options
 * @returns {import('eslint').Linter.Config[]}
 */
export default function angularConfig({ prefix }) {
  return [
    {
      files: ['**/*.ts'],
      rules: {
        '@angular-eslint/directive-selector': [
          'error',
          {
            type: 'attribute',
            prefix,
            style: 'camelCase',
          },
        ],
        '@angular-eslint/component-selector': [
          'error',
          {
            type: 'element',
            prefix,
            style: 'kebab-case',
          },
        ],
        // Reaffirmed explicitly rather than relying on Nx's bundled preset: HTML,
        // SCSS, and TS must always live in their own files, never inline.
        '@angular-eslint/component-max-inline-declarations': [
          'error',
          { animations: 0, styles: 0, template: 0 },
        ],
        '@angular-eslint/prefer-standalone': 'error',
      },
    },
    {
      files: ['**/*.html'],
      rules: {
        '@angular-eslint/template/prefer-control-flow': 'error',
        '@angular-eslint/template/prefer-self-closing-tags': 'error',
        '@angular-eslint/template/no-any': 'error',
      },
    },
  ];
}
