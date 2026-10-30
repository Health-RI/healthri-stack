import { isExternalUrl, isHashOnly, splitInternalUrl } from './link-target';

describe('link targets', () => {
  it.each(['https://example.org', 'http://a.b/c', 'mailto:a@b.nl', '//cdn.example.org/x'])(
    'treats %s as leaving the portal',
    (url) => expect(isExternalUrl(url)).toBe(true),
  );

  it.each(['/services', '/en/services?page=1', 'services', '#top'])(
    'treats %s as a portal link',
    (url) => expect(isExternalUrl(url)).toBe(false),
  );

  it('recognises an in-page anchor', () => {
    expect(isHashOnly('#over')).toBe(true);
    expect(isHashOnly('/over')).toBe(false);
  });

  it('splits a portal link into path, query and fragment for the router', () => {
    expect(splitInternalUrl('/services?f%5B0%5D=service_category%3A3&page=2#top')).toEqual({
      path: '/services',
      queryParams: { 'f[0]': 'service_category:3', page: '2' },
      fragment: 'top',
    });
    expect(splitInternalUrl('/over-het-portaal')).toEqual({
      path: '/over-het-portaal',
      queryParams: {},
      fragment: undefined,
    });
  });

  it('keeps repeated query names as a list and never treats __proto__ specially', () => {
    const { queryParams } = splitInternalUrl('/x?a=1&a=2&__proto__=p');
    expect(queryParams['a']).toEqual(['1', '2']);
    expect(Object.getPrototypeOf(queryParams)).toBe(Object.prototype);
    expect(Object.keys(queryParams)).toContain('__proto__');
  });
});
