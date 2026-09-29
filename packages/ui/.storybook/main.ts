import type { StorybookConfig } from '@storybook/angular';

const config: StorybookConfig = {
  stories: ['../src/**/*.@(mdx|stories.@(js|jsx|ts|tsx))'],
  addons: [],
  framework: {
    name: '@storybook/angular',
    options: {},
  },
  // No usage telemetry from a dev tool - nothing leaves the machine that doesn't need to.
  core: { disableTelemetry: true },
};

export default config;
