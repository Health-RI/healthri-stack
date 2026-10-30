import { TestBed } from '@angular/core/testing';
import { LanguageSwitchService } from './language-switch.service';

describe('LanguageSwitchService', () => {
  const languages = [
    { code: 'nl' as const, label: 'Nederlands' },
    { code: 'en' as const, label: 'English' },
  ];
  const service = TestBed.inject(LanguageSwitchService);

  it('leads to the page’s counterpart in each language', () => {
    const targets = service.targets(
      languages,
      [
        { lang: 'nl', url: '/services/x' },
        { lang: 'en', url: '/en/services/y' },
      ],
      'nl',
    );
    expect(targets.map((t) => [t.code, t.url, t.current])).toEqual([
      ['nl', '/services/x', true],
      ['en', '/en/services/y', false],
    ]);
  });

  it('falls back to a language’s front page when the page has no counterpart', () => {
    const targets = service.targets(languages, [{ lang: 'nl', url: '/only-dutch' }], 'nl');
    expect(targets.find((t) => t.code === 'en')?.url).toBe('/en');
  });
});
