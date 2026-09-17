import nx from '@nx/eslint-plugin';
import baseConfig from '../../eslint.config.mjs';
import angularConfig from '../../eslint.angular.config.mjs';

export default [
  ...nx.configs['flat/angular'],
  ...nx.configs['flat/angular-template'],
  ...baseConfig,
  ...angularConfig({ prefix: 'ui' }),
];
