import baseConfig from '../eslint.config.mjs';

export default [
  ...baseConfig,
  {
    // mermaid.min.js is vendored from npm as published (see start/documentation.md), and .venv
    // is the docs toolchain's virtualenv; neither is code written here.
    ignores: ['assets/mermaid.min.js', '.venv/**'],
  },
];
