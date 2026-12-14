import { describe, expect, it, vi } from 'vitest';
import type { TCGCard } from '@/types/tcg';

vi.mock('axios', () => ({ default: { create: vi.fn(() => ({ get: vi.fn() })) } }));
vi.mock('axios-retry', () => ({
  default: Object.assign(vi.fn(), {
    exponentialDelay: vi.fn(),
    isNetworkOrIdempotentRequestError: vi.fn(),
  }),
}));
vi.mock('@/lib/sentry-observability', () => ({
  attachAxiosSentryInstrumentation: vi.fn(),
  reportFallback: vi.fn(),
  reportHttpFailure: vi.fn(),
}));
vi.mock('./cache', () => ({ getCachedData: vi.fn(), setCachedData: vi.fn() }));

import {
  DEFAULT_TCG_CARD_FILTERS,
  buildCardQueryParams,
  getUnsupportedTcgLangs,
  isTcgLangLimited,
  isTcgLangSupported,
  matchesTCGCardSearchFilters,
  matchesTcgRarityFilter,
  mergeTcgCardPages,
  normalizeTcgPositiveInteger,
  resolveTcgLang,
  sortCardsByReleaseDate,
} from './tcg';

describe('TCG filter, query, and language characterization', () => {
  it('normalizes positive integers and falls back on invalid inputs', () => {
    expect(normalizeTcgPositiveInteger(3.9, 1)).toBe(3);
    expect(normalizeTcgPositiveInteger(0, 48)).toBe(48);
    expect(normalizeTcgPositiveInteger(-5, 48)).toBe(48);
    expect(normalizeTcgPositiveInteger(Number.NaN, 10)).toBe(10);
    expect(normalizeTcgPositiveInteger(Number.POSITIVE_INFINITY, 10)).toBe(10);
  });

  it('resolves TCG card languages and flags unsupported or limited locales', () => {
    expect(resolveTcgLang('fr')).toBe('fr');
    expect(resolveTcgLang('zh')).toBe('en');
    expect(resolveTcgLang('unknown')).toBe('en');
    expect(resolveTcgLang(undefined)).toBe('en');

    expect(isTcgLangSupported('fr')).toBe(true);
    expect(isTcgLangSupported('zh-cn')).toBe(true);
    expect(isTcgLangSupported('zh')).toBe(false);
    expect(getUnsupportedTcgLangs()).toEqual(['zh']);

    expect(isTcgLangLimited('ja')).toBe(true);
    expect(isTcgLangLimited('ko')).toBe(true);
    expect(isTcgLangLimited('en')).toBe(false);
  });

  it('builds TCGdex card query params for card IDs, collector numbers, set IDs, and accented names', () => {
    const cardIdParams = buildCardQueryParams(
      { ...DEFAULT_TCG_CARD_FILTERS, searchTerm: 'base1-4', sortBy: 'id', sortOrder: 'desc' },
      2,
      24,
    );
    expect(cardIdParams.get('pagination:page')).toBe('2');
    expect(cardIdParams.get('pagination:itemsPerPage')).toBe('25');
    expect(cardIdParams.get('sort:field')).toBe('number');
    expect(cardIdParams.get('sort:order')).toBe('DESC');
    expect(cardIdParams.get('id')).toBe('eq:base1-4|BASE1-4');

    const collectorParams = buildCardQueryParams(
      { ...DEFAULT_TCG_CARD_FILTERS, searchTerm: '#4/102' },
      1,
      48,
    );
    expect(collectorParams.get('localId')).toBe('eq:4|04|004');

    const setSearchParams = buildCardQueryParams(
      { ...DEFAULT_TCG_CARD_FILTERS, searchTerm: 'sm9a' },
      1,
      48,
    );
    expect(setSearchParams.get('set.id')).toBe('like:sm9a|SM9A');

    const selectedSetOverridesSearchParams = buildCardQueryParams(
      { ...DEFAULT_TCG_CARD_FILTERS, searchTerm: 'sm9a', selectedSet: 'sm9a' },
      1,
      48,
    );
    expect(selectedSetOverridesSearchParams.get('set.id')).toBe('eq:sm9a');
    expect(selectedSetOverridesSearchParams.get('name')).toBeNull();

    const accentedNameParams = buildCardQueryParams(
      {
        ...DEFAULT_TCG_CARD_FILTERS,
        searchTerm: 'Evoli',
        selectedCategory: 'Pokemon',
        selectedTypes: ['Colorless', 'Fire'],
        selectedPhase: 'Basic',
        selectedTrainerTypes: ['Supporter'],
        selectedEnergyTypes: ['Special'],
        minHp: 40,
        maxHp: 90,
        sortBy: 'marketPrice',
      },
      1,
      48,
    );
    expect(accentedNameParams.get('sort:field')).toBe('name');
    expect(accentedNameParams.get('name')).toContain('evoli');
    expect(accentedNameParams.get('name')).toContain('évoli');
    expect(accentedNameParams.get('category')).toBe('Pokemon');
    expect(accentedNameParams.get('types')).toBe('Colorless|Fire');
    expect(accentedNameParams.get('stage')).toBe('eq:Basic');
    expect(accentedNameParams.get('trainerType')).toBe('Supporter');
    expect(accentedNameParams.get('energyType')).toBe('Special');
    expect(accentedNameParams.getAll('hp')).toEqual(['gte:40', 'lte:90']);
  });

  it('matches rarity filters for canonical rarities, promos, and reverse holos', () => {
    const promoCard: TCGCard = { id: 'svp-1', localId: '1', name: 'Pikachu', variants: { wPromo: true } };
    const reverseCard: TCGCard = { id: 'sv1-1', localId: '1', name: 'Sprigatito', variants: { reverse: true } };
    const irCard: TCGCard = { id: 'sv1-200', localId: '200', name: 'Riolu', rarity: 'Illustration Rare' };

    expect(matchesTcgRarityFilter(promoCard, 'Promo')).toBe(true);
    expect(matchesTcgRarityFilter(reverseCard, 'Reverse Holo')).toBe(true);
    expect(matchesTcgRarityFilter(irCard, 'illustration rare')).toBe(true);
    expect(matchesTcgRarityFilter(irCard, 'Hyper Rare')).toBe(false);
  });

  it('merges card pages without duplicates while preserving order', () => {
    const merged = mergeTcgCardPages([
      [
        { id: 'sv1-1', localId: '1', name: 'A' },
        { id: 'sv1-2', localId: '2', name: 'B' },
      ],
      [
        { id: 'sv1-2', localId: '2', name: 'B duplicate' },
        { id: '', localId: '0', name: 'Empty ID' },
        { id: 'sv1-3', localId: '3', name: 'C' },
      ],
    ]);

    expect(merged.map((card) => card.id)).toEqual(['sv1-1', 'sv1-2', 'sv1-3']);
  });

  it('evaluates full local TCG card search filters accurately', () => {
    const card: TCGCard = {
      id: 'sv1-198',
      localId: '198',
      name: 'Gardevoir ex',
      category: 'Pokemon',
      types: ['Psychic'],
      stage: 'Stage2',
      hp: 310,
      rarity: 'Special Illustration Rare',
      illustrator: 'Jiro Sasumo',
      regulationMark: 'G',
      legal: { standard: true, expanded: true },
      set: { id: 'sv1', name: 'Scarlet & Violet', releaseDate: '2023-03-31' },
      pricing: { cardmarket: { unit: 'EUR', trend: 25.5 } },
    };

    expect(matchesTCGCardSearchFilters(card, {
      selectedCategory: 'Pokemon',
      selectedSet: 'sv1',
      selectedTypes: ['Psychic'],
      selectedPhase: 'Stage2',
      minHp: 300,
      maxHp: 320,
      selectedRarity: 'Special Illustration Rare',
      illustrator: 'sasumo',
      regulationMark: 'g',
      priceMin: 20,
      priceMax: 30,
      releaseStart: '2023-01-01',
      releaseEnd: '2023-12-31',
      legalities: ['standard'],
      ownedState: 'owned',
    }, { ownedIds: new Set(['sv1-198']) })).toBe(true);

    expect(matchesTCGCardSearchFilters(card, { priceMin: 30 })).toBe(false);
    expect(matchesTCGCardSearchFilters(card, { releaseEnd: '2023-03-01' })).toBe(false);
    expect(matchesTCGCardSearchFilters(card, { illustrator: 'Arita' })).toBe(false);
    expect(matchesTCGCardSearchFilters(card, { regulationMark: 'H' })).toBe(false);
    expect(matchesTCGCardSearchFilters(card, { ownedState: 'wishlist' }, { wishlistIds: new Set() })).toBe(false);
    expect(matchesTCGCardSearchFilters(card, { ownedState: 'missing' }, { ownedIds: new Set(['sv1-198']) })).toBe(false);

    const basicEnergy: TCGCard = { id: 'sve-1', localId: '1', name: 'Grass Energy', category: 'Energy', energyType: 'Normal' };
    expect(matchesTCGCardSearchFilters(basicEnergy, { selectedEnergyTypes: ['Basic'] })).toBe(true);
    expect(matchesTCGCardSearchFilters(basicEnergy, { selectedEnergyTypes: ['Special'] })).toBe(false);

    const supporter: TCGCard = { id: 'sv1-180', localId: '180', name: 'Nemona', category: 'Trainer', trainerType: 'Supporter' };
    expect(matchesTCGCardSearchFilters(supporter, { selectedTrainerTypes: ['Supporter'] })).toBe(true);
    expect(matchesTCGCardSearchFilters(supporter, { selectedTrainerTypes: ['Item'] })).toBe(false);
  });

  it('sorts cards by release date descending with collector number tie-breaker', () => {
    const cards: TCGCard[] = [
      { id: 'base1-10', localId: '10', name: 'Older 10', set: { id: 'base1', name: 'Base', releaseDate: '1999-01-09' } },
      { id: 'sv1-10', localId: '10', name: 'Newer 10', set: { id: 'sv1', name: 'SV1', releaseDate: '2023-03-31' } },
      { id: 'sv1-2', localId: '2', name: 'Newer 2', set: { id: 'sv1', name: 'SV1', releaseDate: '2023-03-31' } },
      { id: 'promo-1', localId: '1', name: 'Undated' },
    ];

    expect(sortCardsByReleaseDate(cards).map((card) => card.id)).toEqual([
      'sv1-2',
      'sv1-10',
      'base1-10',
      'promo-1',
    ]);
  });
});
