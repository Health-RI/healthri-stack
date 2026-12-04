// Stylelint for every SCSS file in the workspace — see the `angular-keycloak-app` skill's "Shared
// styling" section for the rules these enforce and why. Run per project via each project's `stylelint` Nx target (its
// executor/options/caching live once in nx.json's `targetDefaults`, not per project).
//
// The design-token rules are the point of this config: components and pages may only read
// `packages/health-ri-theme`'s custom properties, never a literal color or font size, so a
// retheme (dark mode included) stays a token change instead of a hunt through component SCSS.

/** Color functions that would let a literal color in by the back door (`rgb(0 0 0)` etc.). */
const COLOR_LITERAL_FUNCTIONS = [
  'rgb',
  'rgba',
  'hsl',
  'hsla',
  'hwb',
  'lab',
  'lch',
  'oklab',
  'oklch',
  'color',
];

/** The only `font-size` values allowed outside the token definitions. */
const TOKEN_FONT_SIZES = ['/^var\\(--font-size-[a-z]+\\)$/', 'inherit'];

/** @type {import('stylelint').Config} */
export default {
  extends: ['stylelint-config-standard-scss'],
  // Where tokens are defined, for `no-unknown-custom-properties`: the shared theme's, and every
  // app's own `_app-tokens.scss` (the same glob convention as the override below). Parsed as SCSS,
  // since stylelint reads reference files with the plain CSS parser otherwise.
  referenceFiles: [
    {
      files: ['packages/health-ri-theme/src/_tokens.scss', 'apps/*/src/_app-tokens.scss'],
      customSyntax: 'postcss-scss',
    },
  ],
  rules: {
    // BEM (`block__element--modifier`, each part kebab-case) is this workspace's class naming
    // convention (`.btn--primary`, `.banner--danger`, `.header__nav-link--active`); the standard config's plain
    // kebab-case pattern rejects the `--`/`__` separators.
    'selector-class-pattern': [
      '^[a-z][a-z0-9]*(-[a-z0-9]+)*(__[a-z0-9]+(-[a-z0-9]+)*)?(--[a-z0-9]+(-[a-z0-9]+)*)?$',
      {
        message: (selector) => `Expected class selector "${selector}" to be BEM, kebab-case`,
      },
    ],
    // Angular's own view-encapsulation escape hatch — for styling a consumer's projected content.
    'selector-pseudo-element-no-unknown': [true, { ignorePseudoElements: ['ng-deep'] }],
    // `nx g @nx/angular:component --style=scss` generates an empty `.scss` per component and
    // wires it up via `styleUrl`; an empty one is a component that simply has no styles yet.
    'no-empty-source': null,
    // A bare `//` line is how this workspace separates paragraphs inside one comment block.
    'scss/comment-no-empty': null,

    'color-no-hex': true,
    'color-named': 'never',
    'function-disallowed-list': COLOR_LITERAL_FUNCTIONS,
    'declaration-property-value-allowed-list': {
      'font-size': TOKEN_FONT_SIZES,
    },
    // Unitless line heights only (a ratio of the element's own font size): a `rem`/`px` line
    // height is inherited as a fixed length, so nested text at another size gets a wrong one.
    'declaration-property-unit-allowed-list': { 'line-height': [] },
    // Every `var(--x)` reads a token from `referenceFiles` or a property this file declares; a
    // component property set at runtime (a `[style.--x]` binding) is read with a fallback. An
    // undefined `var()` otherwise renders as the property's initial value, silently: a misspelt
    // or never-added token on a border draws it black.
    'no-unknown-custom-properties': true,
  },
  overrides: [
    {
      // SVG artwork, not page UI: the shape diagram's `<text>` sizes are in the SVG's own
      // viewBox units, laid out against box sizes computed in `schema-shape-diagram.ts`, so the
      // page type scale doesn't apply to them.
      files: [
        'apps/fair-data-point-client/src/app/schemas/schema-shape-diagram/schema-shape-diagram.scss',
      ],
      rules: {
        'declaration-property-value-allowed-list': null,
      },
    },
    {
      // The one place literal values legitimately live: the token definitions themselves — the
      // shared theme's, and an app's own `_app-tokens.scss` for the values only that app needs
      // (a type scale or brand color the shared theme doesn't have). The glob is a convention any
      // app can follow, not a list that grows per app.
      files: ['packages/health-ri-theme/src/_tokens.scss', 'apps/*/src/_app-tokens.scss'],
      rules: {
        'color-no-hex': null,
        'color-named': null,
        'function-disallowed-list': null,
        'declaration-property-value-allowed-list': null,
      },
    },
  ],
};
