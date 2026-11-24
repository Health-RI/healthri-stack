// Settings for running the production build on this machine (`pnpm nx serve-static`). The
// container image replaces this file when it starts, from environment variables.
window.__FDP_CONFIG__ = {
  apiBaseUrl: 'http://localhost:8081',
  keycloak: { url: 'http://localhost:8080', realm: 'healthri', clientId: 'fair-data-point-client' },
};
