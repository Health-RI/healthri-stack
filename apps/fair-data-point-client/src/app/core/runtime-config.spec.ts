import { loadRuntimeConfig, parseRuntimeConfig } from './runtime-config';

const valid = {
  apiBaseUrl: 'https://api.example.org',
  keycloak: {
    url: 'https://auth.example.org',
    realm: 'healthri',
    clientId: 'fair-data-point-client',
  },
};

describe('parseRuntimeConfig', () => {
  it('accepts a complete config', () => {
    expect(parseRuntimeConfig(valid)).toEqual(valid);
  });

  it.each([
    ['not an object', null, 'apiBaseUrl'],
    ['no api url', { ...valid, apiBaseUrl: undefined }, 'apiBaseUrl'],
    ['an empty api url', { ...valid, apiBaseUrl: '' }, 'apiBaseUrl'],
    ['no keycloak section', { apiBaseUrl: valid.apiBaseUrl }, 'keycloak.url'],
    ['no realm', { ...valid, keycloak: { ...valid.keycloak, realm: undefined } }, 'keycloak.realm'],
    [
      'an empty client id',
      { ...valid, keycloak: { ...valid.keycloak, clientId: '' } },
      'keycloak.clientId',
    ],
  ])('rejects %s, naming the setting', (_case, value, setting) => {
    expect(() => parseRuntimeConfig(value)).toThrow(setting);
  });

  it('rejects an api url with a trailing slash', () => {
    expect(() => parseRuntimeConfig({ ...valid, apiBaseUrl: 'https://api.example.org/' })).toThrow(
      'slash',
    );
  });
});

describe('loadRuntimeConfig', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reads config.json next to the page', async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(valid) });
    globalThis.fetch = fetchMock;

    await expect(loadRuntimeConfig()).resolves.toEqual(valid);
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/config\.json$/);
  });

  it('fails loudly when the file cannot be loaded', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue({ ok: false, status: 404 });

    await expect(loadRuntimeConfig()).rejects.toThrow('HTTP 404');
  });
});
