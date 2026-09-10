import playwright from 'eslint-plugin-playwright';
import nx from '@nx/eslint-plugin';
import baseConfig from '../../eslint.config.mjs';
import angularConfig from '../../eslint.angular.config.mjs';

export default [
  // Scoped to e2e/ only — its `files` glob is otherwise unset and would
  // wrongly apply Playwright's rules (e.g. no-standalone-expect) to the
  // Jest unit-test specs under src/ too.
  { ...playwright.configs['flat/recommended'], files: ['e2e/**/*.ts'] },
  ...nx.configs['flat/angular'],
  ...nx.configs['flat/angular-template'],
  ...baseConfig,
  ...angularConfig({ prefix: 'ctg' }),
];
