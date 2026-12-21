import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SealedProductMetadata } from '@primedex/core/types/sealed';
import {
  formatPokepediaReleaseDate,
  SealedMetadataSection,
} from './SealedMetadataSection';

const t = (key: string) => key;

function makeMetadata(overrides: Partial<SealedProductMetadata> = {}): SealedProductMetadata {
  return {
    cardmarketProductId: 12345,
    source: 'pokepedia',
    market: 'fr',
    variantKey: 'default',
    pokepediaPageId: 100,
    pokepediaRevisionId: 200,
    pokepediaTitle: 'Coffret Dracaufeu',
    sourceUrl: 'https://www.pokepedia.fr/Coffret_Dracaufeu',
    license: 'CC BY-NC-SA 3.0',
    nameFr: null,
    nameEn: null,
    productType: null,
    ean: null,
    releaseDateFr: null,
    releaseDatePrecision: 'unknown',
    expansions: [],
    boosterCount: null,
    boosters: [],
    promoCards: [],
    isFrenchExclusive: false,
    hasJumboCard: false,
    hasStampedCard: false,
    notes: [],
    matchStatus: 'certain',
    matchMethod: 'exact_name',
    matchConfidence: 0.99,
    matchedAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

describe('formatPokepediaReleaseDate', () => {
  it('formats day precision dates in the requested locale', () => {
    const fr = formatPokepediaReleaseDate('2023-09-22', 'day', 'fr');
    expect(fr).toContain('2023');
    expect(fr).toContain('22');
    expect(fr?.toLowerCase()).toContain('septembre');

    const en = formatPokepediaReleaseDate('2023-09-22', 'day', 'en');
    expect(en).toContain('2023');
    expect(en).toContain('22');
    expect(en?.toLowerCase()).toContain('september');
  });

  it('formats month precision dates without inventing a day', () => {
    const fr = formatPokepediaReleaseDate('2023-09', 'month', 'fr');
    expect(fr?.toLowerCase()).toContain('septembre');
    expect(fr).toContain('2023');
    expect(fr).not.toMatch(/\b0?1\b/);
  });

  it('formats quarter precision dates for French and other locales', () => {
    expect(formatPokepediaReleaseDate('2026-Q1', 'quarter', 'fr')).toBe('1er trimestre 2026');
    expect(formatPokepediaReleaseDate('2026-Q4', 'quarter', 'fr')).toBe('4e trimestre 2026');
    expect(formatPokepediaReleaseDate('2026-Q4', 'quarter', 'en')).toBe('Q4 2026');
  });

  it('formats year precision dates as YYYY', () => {
    expect(formatPokepediaReleaseDate('2024', 'year', 'fr')).toBe('2024');
  });

  it('returns null for unknown precision, null, empty, or invalid values', () => {
    expect(formatPokepediaReleaseDate(null, 'day', 'fr')).toBeNull();
    expect(formatPokepediaReleaseDate('2023-09-22', 'unknown', 'fr')).toBeNull();
    expect(formatPokepediaReleaseDate('', 'year', 'fr')).toBeNull();
    expect(formatPokepediaReleaseDate('2023-02-30', 'day', 'fr')).toBeNull();
    expect(formatPokepediaReleaseDate('2023-13', 'month', 'fr')).toBeNull();
    expect(formatPokepediaReleaseDate('2023-Q5', 'quarter', 'fr')).toBeNull();
    expect(formatPokepediaReleaseDate('invalid', 'year', 'fr')).toBeNull();
  });
});

describe('SealedMetadataSection', () => {
  it('renders nothing when metadata is null or undefined', () => {
    const htmlNull = renderToStaticMarkup(
      createElement(SealedMetadataSection, {
        metadata: null,
        cardmarketName: 'Charizard Box',
        language: 'fr',
        t,
      }),
    );
    const htmlUndefined = renderToStaticMarkup(
      createElement(SealedMetadataSection, {
        metadata: undefined,
        cardmarketName: 'Charizard Box',
        language: 'fr',
        t,
      }),
    );
    expect(htmlNull).toBe('');
    expect(htmlUndefined).toBe('');
  });

  it('renders nothing when metadata has no populated display fields', () => {
    const html = renderToStaticMarkup(
      createElement(SealedMetadataSection, {
        metadata: makeMetadata(),
        cardmarketName: 'Charizard Box',
        language: 'fr',
        t,
      }),
    );
    expect(html).toBe('');
  });

  it('hides nameFr when identical to cardmarketName (case-insensitive)', () => {
    const html = renderToStaticMarkup(
      createElement(SealedMetadataSection, {
        metadata: makeMetadata({
          nameFr: 'coffret dracaufeu',
          boosterCount: 4,
        }),
        cardmarketName: 'Coffret Dracaufeu',
        language: 'fr',
        t,
      }),
    );
    expect(html).not.toContain('tcg.sealed.metadata.name_fr');
    expect(html).toContain('tcg.sealed.metadata.booster_count');
    expect(html).toContain('4');
  });

  it('renders only populated fields, badges, boosters, promo links, and Poképédia attribution', () => {
    const html = renderToStaticMarkup(
      createElement(SealedMetadataSection, {
        metadata: makeMetadata({
          nameFr: 'Coffret Dracaufeu ex',
          releaseDateFr: '2023-09-22',
          releaseDatePrecision: 'day',
          boosterCount: 4,
          ean: '0820650556128',
          isFrenchExclusive: true,
          hasJumboCard: true,
          hasStampedCard: true,
          boosters: [
            { setNameFr: 'Écarlate et Violet - 151', count: 4 },
          ],
          promoCards: [
            {
              name: 'Dracaufeu-ex',
              setCode: 'SVP',
              cardNumber: '056',
              tcgdexCardId: 'sv03.5-056',
              isJumbo: true,
              isStamped: true,
              stampText: 'Avant-première',
            },
            {
              name: 'Salamèche',
              setCode: 'SVP',
              cardNumber: '044',
              isJumbo: false,
              isStamped: false,
            },
          ],
        }),
        cardmarketName: 'Charizard ex Box',
        language: 'fr',
        t,
      }),
    );

    expect(html).toContain('tcg.sealed.metadata.title');
    expect(html).toContain('Coffret Dracaufeu ex');
    expect(html).toContain('0820650556128');
    expect(html).toContain('tcg.sealed.metadata.french_exclusive');
    expect(html).toContain('tcg.sealed.metadata.has_jumbo');
    expect(html).toContain('tcg.sealed.metadata.has_stamped');
    expect(html).toContain('Écarlate et Violet - 151');
    expect(html).toContain('4 ×');
    expect(html).toContain('href="/fr/tcg/cards/sv03.5-056"');
    expect(html).toContain('Salamèche');
    expect(html).toContain('Avant-première');
    expect(html).toContain('href="https://www.pokepedia.fr/Coffret_Dracaufeu"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('tcg.sealed.metadata.source_attribution');
  });
});
