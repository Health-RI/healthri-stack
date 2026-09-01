// Shared strict Angular ruleset for every apps/*-client project. See the
// `angular-keycloak-app` skill and CLAUDE.md's engineering philosophy section.
export default [
  {
    files: ['**/*.ts'],
    rules: {
      '@angular-eslint/directive-selector': [
        'error',
        {
          type: 'attribute',
          prefix: 'app',
          style: 'camelCase',
        },
      ],
      '@angular-eslint/component-selector': [
        'error',
        {
          type: 'element',
          prefix: 'app',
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
