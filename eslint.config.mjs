import nx from '@nx/eslint-plugin';
import tseslint from 'typescript-eslint';
import security from 'eslint-plugin-security';

export default tseslint.config(
  ...nx.configs['flat/base'],
  ...nx.configs['flat/typescript'],
  ...nx.configs['flat/javascript'],
  {
    ignores: ['**/dist', '**/out-tsc'],
  },
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx'],
    rules: {
      '@nx/enforce-module-boundaries': [
        'error',
        {
          enforceBuildableLibDependency: true,
          allow: ['^.*/eslint(\\.\\w+)?\\.config\\.[cm]?[jt]s$'],
          depConstraints: [
            {
              sourceTag: '*',
              onlyDependOnLibsWithTags: ['*'],
            },
          ],
        },
      ],
    },
  },
  // Security-first, as-strict-as-possible baseline for all TS/JS source. See
  // CLAUDE.md's "Engineering philosophy" section for the reasoning. Scoped via
  // `extends` (rather than spread at the top level) so it doesn't leak onto
  // non-TS/JS files such as .html.
  {
    files: [
      '**/*.ts',
      '**/*.tsx',
      '**/*.cts',
      '**/*.mts',
      '**/*.js',
      '**/*.jsx',
      '**/*.cjs',
      '**/*.mjs',
    ],
    extends: [
      ...tseslint.configs.strict,
      ...tseslint.configs.stylistic,
      security.configs.recommended,
    ],
    rules: {
      // window.alert()/confirm()/prompt() are never acceptable UX or error handling.
      'no-alert': 'error',
      eqeqeq: ['error', 'always'],
      curly: ['error', 'all'],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      // `strict` flags a class with no members as pointless - true for a plain TS class, but not
      // for an Angular marker directive (e.g. `@health-ri/ui`'s `Select`/`TextField`/`Checkbox`),
      // whose entire purpose is the decorator's metadata (selector + host bindings), not members.
      '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
    },
  },
);
