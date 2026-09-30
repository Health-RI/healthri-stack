export const environment = {
  production: false,
  apiBaseUrl: 'http://localhost:8082',
  keycloak: {
    url: 'http://localhost:8080',
    realm: 'healthri',
    clientId: 'federated-catalog-client',
  },
};
