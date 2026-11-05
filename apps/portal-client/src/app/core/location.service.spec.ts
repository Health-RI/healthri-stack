import { homePath, languageOfPath, portalPath } from './location.service';

describe('portal location helpers', () => {
  it('reduces a URL to its portal path', () => {
    expect(portalPath('/services?f%5B0%5D=roles%3A58#top')).toBe('/services');
    expect(portalPath('/services/')).toBe('/services');
    expect(portalPath('/')).toBe('/');
    expect(portalPath('')).toBe('/');
    expect(portalPath('/en/')).toBe('/en');
  });

  it('puts English under /en and everything else in Dutch', () => {
    expect(languageOfPath('/en')).toBe('en');
    expect(languageOfPath('/en/services')).toBe('en');
    expect(languageOfPath('/services')).toBe('nl');
    expect(languageOfPath('/english-course')).toBe('nl');
    expect(languageOfPath('/')).toBe('nl');
  });

  it('knows each language’s front page', () => {
    expect(homePath('nl')).toBe('/');
    expect(homePath('en')).toBe('/en');
  });
});
