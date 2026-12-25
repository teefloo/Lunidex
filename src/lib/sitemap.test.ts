import { describe, expect, it } from 'vitest';

import {
  HIGH_VOLUME_SITEMAP_LOCALES,
  SITEMAP_FILE_DESCRIPTORS,
  SITEMAP_MAX_URLS,
  assertSitemapIntegrity,
  buildAbilitiesSitemapEntries,
  buildGuidesSitemapEntries,
  buildItemsSitemapEntries,
  buildMovesSitemapEntries,
  buildPokemonSitemapEntries,
  buildStaticSitemapEntries,
  buildTcgCardSitemapEntries,
  renderUrlset,
  splitSitemapEntries,
  validateSitemapDocumentSize,
} from './sitemap';

describe('localized sitemaps', () => {
  it('lists the localized URL itself in each page alternate set', () => {
    const entries = buildPokemonSitemapEntries([{ name: 'pikachu', url: 'ignored' }], 'fr');

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      url: 'https://lunidex.app/fr/pokemon/pikachu',
      alternates: {
        fr: 'https://lunidex.app/fr/pokemon/pikachu',
        en: 'https://lunidex.app/en/pokemon/pikachu',
        'x-default': 'https://lunidex.app/en/pokemon/pikachu',
      },
    });
    expect(renderUrlset(entries)).toContain('hreflang="fr" href="https://lunidex.app/fr/pokemon/pikachu"');
  });

  it('includes all translated legacy guides and only translated editorial variants', () => {
    const frenchGuides = buildGuidesSitemapEntries('fr');
    const germanGuides = buildGuidesSitemapEntries('de');

    expect(frenchGuides.some((entry) => entry.url.endsWith('/fr/guides/pokemon-card-collection-tracker'))).toBe(true);
    expect(frenchGuides.some((entry) => entry.url.endsWith('/fr/guides/organize-pokemon-card-collection'))).toBe(true);
    expect(germanGuides.some((entry) => entry.url.endsWith('/de/guides/pokemon-card-collection-tracker'))).toBe(true);
    expect(germanGuides.some((entry) => entry.url.endsWith('/de/guides/organize-pokemon-card-collection'))).toBe(false);
    expect(germanGuides.find((entry) => entry.url.endsWith('/de/guides/pokemon-card-collection-tracker'))?.lastModified)
      .toBe('2026-12-21');
  });

  it('keeps every static locale entry aligned with its indexable alternates', () => {
    const english = buildStaticSitemapEntries('en');
    const french = buildStaticSitemapEntries('fr');

    expect(english.some((entry) => entry.url.endsWith('/en/about'))).toBe(true);
    expect(english.some((entry) => entry.url.endsWith('/en/tcg/pull-rates'))).toBe(true);
    expect(french.some((entry) => entry.url.endsWith('/fr/tcg/booster-value'))).toBe(true);
    expect(buildStaticSitemapEntries('ja').find((entry) => entry.url.endsWith('/ja/tcg/pull-rates'))?.alternates?.ko).toBe('https://lunidex.app/ko/tcg/pull-rates');
    expect(french.some((entry) => entry.url.endsWith('/fr/about'))).toBe(true);
    expect(french.some((entry) => entry.url.endsWith('/fr/30e-anniversaire'))).toBe(true);
    expect(buildStaticSitemapEntries('de').some((entry) => entry.url.endsWith('/de/30e-anniversaire'))).toBe(false);
    expect(french.find((entry) => entry.url.endsWith('/fr/30e-anniversaire'))?.alternates).toEqual({
      en: 'https://lunidex.app/en/30e-anniversaire',
      fr: 'https://lunidex.app/fr/30e-anniversaire',
      'x-default': 'https://lunidex.app/en/30e-anniversaire',
    });
  });

  it('reports translated FAQ and About updates across locales, with product edits in English and French', () => {
    for (const language of ['en', 'fr'] as const) {
      const entries = buildStaticSitemapEntries(language);
      for (const route of ['team', 'pokedex', 'tcg', 'faq', 'about']) {
        expect(entries.find((entry) => entry.url.endsWith(`/${language}/${route}`))?.lastModified)
          .toBe('2026-12-21');
      }
    }

    const japanese = buildStaticSitemapEntries('ja');
    for (const route of ['team', 'pokedex', 'tcg']) {
      expect(japanese.find((entry) => entry.url.endsWith(`/ja/${route}`))?.lastModified).toBeUndefined();
    }
    for (const route of ['faq', 'about']) {
      expect(japanese.find((entry) => entry.url.endsWith(`/ja/${route}`))?.lastModified).toBe('2026-12-21');
    }
    expect(japanese.find((entry) => entry.url.endsWith('/ja/blog'))?.lastModified).toBe('2026-12-21');
  });

  it('includes every indexable TCG card locale and four stable sitemap fragments', () => {
    const tcgCardDescriptors = SITEMAP_FILE_DESCRIPTORS.filter((descriptor) => descriptor.family === 'tcg-cards');
    const excludedLocales = ['it', 'ja', 'ko', 'zh'] as const;

    expect(tcgCardDescriptors).toHaveLength(16);
    expect(new Set(tcgCardDescriptors.map(({ language }) => language))).toEqual(new Set(HIGH_VOLUME_SITEMAP_LOCALES));
    for (const locale of excludedLocales) {
      expect(tcgCardDescriptors.some((descriptor) => descriptor.language === locale)).toBe(false);
    }
    expect(tcgCardDescriptors.filter((descriptor) => descriptor.language === 'en').map(({ id }) => id)).toEqual([
      'tcg-cards',
      'tcg-cards-2',
      'tcg-cards-3',
      'tcg-cards-4',
    ]);

    expect(SITEMAP_FILE_DESCRIPTORS.some(({ id }) => id === 'pokemon-ko')).toBe(true);
    expect(SITEMAP_FILE_DESCRIPTORS.some(({ id }) => id === 'static-ko')).toBe(true);
    expect(SITEMAP_FILE_DESCRIPTORS.some(({ id }) => id === 'tcg-sets-ko')).toBe(true);

    const familyBuilders = [
      { family: 'tcg-cards', build: (lang: (typeof HIGH_VOLUME_SITEMAP_LOCALES)[number]) => buildTcgCardSitemapEntries(['base1-1'], lang), path: 'tcg/cards/base1-1' },
      { family: 'moves', build: (lang: (typeof HIGH_VOLUME_SITEMAP_LOCALES)[number]) => buildMovesSitemapEntries(['thunderbolt'], lang), path: 'moves/thunderbolt' },
      { family: 'abilities', build: (lang: (typeof HIGH_VOLUME_SITEMAP_LOCALES)[number]) => buildAbilitiesSitemapEntries(['static'], lang), path: 'abilities/static' },
      { family: 'items', build: (lang: (typeof HIGH_VOLUME_SITEMAP_LOCALES)[number]) => buildItemsSitemapEntries(['potion'], lang), path: 'items/potion' },
    ] as const;

    const expectedKeys = [...HIGH_VOLUME_SITEMAP_LOCALES, 'x-default'].sort();

    for (const { family, build, path } of familyBuilders) {
      const descriptors = SITEMAP_FILE_DESCRIPTORS.filter((descriptor) => descriptor.family === family);
      for (const locale of excludedLocales) {
        expect(descriptors.some((descriptor) => descriptor.language === locale)).toBe(false);
      }

      const byLocale = new Map(HIGH_VOLUME_SITEMAP_LOCALES.map((lang) => [lang, build(lang)[0]!]));
      for (const [lang, entry] of byLocale) {
        expect(entry.url).toBe(`https://lunidex.app/${lang}/${path}`);
        const alternates = entry.alternates ?? {};
        expect(Object.keys(alternates).sort()).toEqual(expectedKeys);
        expect(alternates[lang]).toBe(entry.url);
        expect(alternates['x-default']).toBe(`https://lunidex.app/en/${path}`);

        for (const excluded of excludedLocales) {
          expect(alternates[excluded]).toBeUndefined();
        }

        for (const targetLang of HIGH_VOLUME_SITEMAP_LOCALES) {
          const targetEntry = byLocale.get(targetLang)!;
          expect(alternates[targetLang]).toBe(targetEntry.url);
          expect(targetEntry.alternates?.[lang]).toBe(entry.url);
        }
      }
    }
  });

  it('splits sitemap entries into deterministic, non-overlapping chunks', () => {
    const entries = Array.from({ length: 11 }, (_, index) => ({ url: `https://lunidex.app/en/pokemon/${index}` }));
    const chunks = splitSitemapEntries(entries, 4);

    expect(chunks.map((chunk) => chunk.length)).toEqual([3, 3, 3, 2]);
    expect(chunks.flat().map(({ url }) => url)).toEqual(entries.map(({ url }) => url));
  });

  it('rejects localized private routes from public sitemaps', () => {
    expect(() => assertSitemapIntegrity([
      { url: 'https://lunidex.app/fr/tcg/collection' },
    ], 'static')).toThrow(/Private URL/);
    expect(() => assertSitemapIntegrity([
      { url: 'https://lunidex.app/en/tcg/sealed/products/123' },
    ], 'static')).toThrow(/Private URL/);
    expect(() => assertSitemapIntegrity([
      { url: 'https://lunidex.app/en/tcg/sealed/market/123', alternates: { en: 'https://lunidex.app/en/tcg/sealed/market/123' } },
    ], 'sealed-products')).not.toThrow();
  });

  it('enforces both sitemap protocol limits', () => {
    expect(() => validateSitemapDocumentSize(SITEMAP_MAX_URLS + 1, 100)).toThrow(/50,000/);
    expect(() => validateSitemapDocumentSize(1, 50 * 1024 * 1024 + 1)).toThrow(/50 MB/);
    expect(() => validateSitemapDocumentSize(SITEMAP_MAX_URLS, 50 * 1024 * 1024)).not.toThrow();
  });
});
