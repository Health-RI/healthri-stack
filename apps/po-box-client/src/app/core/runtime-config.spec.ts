import { loadRuntimeConfig, parseRuntimeConfig } from './runtime-config';

const valid = { apiBaseUrl: 'https://api.example.org' };

describe('parseRuntimeConfig', () => {
  it('accepts a complete config', () => {
    expect(parseRuntimeConfig(valid)).toEqual(valid);
  });

  it.each([
    ['not an object', null],
    ['no api url', {}],
    ['an empty api url', { apiBaseUrl: '' }],
    ['an api url that is not text', { apiBaseUrl: 8094 }],
  ])('rejects %s, naming the setting', (_case, value) => {
    expect(() => parseRuntimeConfig(value)).toThrow('apiBaseUrl');
  });

  it('rejects an api url with a trailing slash', () => {
    expect(() => parseRuntimeConfig({ apiBaseUrl: 'https://api.example.org/' })).toThrow('slash');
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

  it('says so, rather than guessing, when the file is missing', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue({ ok: false, status: 404 });

    await expect(loadRuntimeConfig()).rejects.toThrow('HTTP 404');
  });
});
