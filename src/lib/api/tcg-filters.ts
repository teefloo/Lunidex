import { getCanonicalTcgRarity } from '@/lib/tcg-rarity';
import {
  DEFAULT_TCG_CARD_LANGUAGE,
  isTCGCardLanguage,
  normalizeTCGCardLanguage,
  type TCGCardLanguage,
} from '@/lib/tcg-language';
import { getCardMarketValue } from '@/lib/tcg-collection';
import type {
  TCGCard,
  TCGCardCategoryFilter,
  TCGCardFilters,
  TCGCardSortField,
  TCGCardSortOrder,
} from '@/types/tcg';

// `zh` was the former Lunidex locale alias, not a TCGdex code. Keep it as an
// invalid/unsupported input so it cannot silently select a different card
// language; callers should choose zh-cn or zh-tw explicitly.
const unsupportedTcgLangs = new Set(['zh']);
const limitedTcgLangs = new Set(['ko', 'ja']);

export const TCG_CARD_CATEGORIES: TCGCardCategoryFilter[] = ['all', 'Pokemon', 'Trainer', 'Energy'];
export const TCG_POKEMON_TYPES = ['Colorless', 'Fire', 'Water', 'Lightning', 'Grass', 'Fighting', 'Psychic', 'Darkness', 'Dragon', 'Fairy', 'Metal'];
export const TCG_TRAINER_TYPES = ['Supporter', 'Item', 'Stadium', 'Tool', 'Ace Spec', 'Technical Machine', 'Goldenrod Game Corner', "Rocket's Secret Machine"];
export const TCG_ENERGY_TYPES = ['Basic', 'Special'];
export const TCG_POKEMON_STAGES = ['Basic', 'Stage1', 'Stage2', 'LevelX', 'V', 'VMAX', 'VSTAR', 'EX', 'GX', 'MEGA'];
export const TCG_GLOBAL_RARITIES = [
  'Common',
  'Uncommon',
  'Rare',
  'Double Rare',
  'Ultra Rare',
  'Illustration Rare',
  'Special Illustration Rare',
  'Hyper Rare',
  'Secret Rare',
  'Promo',
  'Trainer Gallery',
  'Amazing Rare',
  'Radiant Rare',
  'Rare Holo',
  'Rare Holo GX',
  'Rare Holo V',
  'Rare Holo VMAX',
  'Rare Holo VSTAR',
  'Rare Rainbow',
  'Rare Secret',
  'Reverse Holo',
];

export const DEFAULT_TCG_CARD_FILTERS: TCGCardFilters = {
  selectedCategory: 'all',
  sortBy: 'id',
  sortOrder: 'asc',
  ownedState: 'all',
};

export function normalizeTcgPositiveInteger(value: number, fallback: number) {
  if (!Number.isFinite(value)) return fallback;

  const normalized = Math.floor(value);
  return normalized >= 1 ? normalized : fallback;
}

export function resolveTcgLang(lang: string | null | undefined): TCGCardLanguage {
  const normalized = normalizeTCGCardLanguage(lang, DEFAULT_TCG_CARD_LANGUAGE) ?? DEFAULT_TCG_CARD_LANGUAGE;
  return unsupportedTcgLangs.has(normalized) ? DEFAULT_TCG_CARD_LANGUAGE : normalized;
}

export function isTcgLangSupported(lang: string): boolean {
  if (!isTCGCardLanguage(lang)) return false;
  return !unsupportedTcgLangs.has(lang);
}

export function getUnsupportedTcgLangs(): readonly string[] {
  return Array.from(unsupportedTcgLangs);
}

export function isTcgLangLimited(lang: string): boolean {
  return isTCGCardLanguage(lang) && limitedTcgLangs.has(lang);
}

export function normalizeFilterValue(value: string) {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2019\u2018\u201C\u201D`]/g, "'")
    .replace(/[^a-z0-9']+/g, '');
}

const TCG_SEARCH_ACCENT_VARIANTS: Readonly<Record<string, readonly string[]>> = {
  a: ['à', 'á', 'â', 'ã', 'ä', 'å'],
  c: ['ç'],
  e: ['è', 'é', 'ê', 'ë'],
  i: ['ì', 'í', 'î', 'ï'],
  n: ['ñ'],
  o: ['ò', 'ó', 'ô', 'õ', 'ö'],
  u: ['ù', 'ú', 'û', 'ü'],
  y: ['ý', 'ÿ'],
};
const MAX_TCG_SEARCH_VARIANTS = 128;

function getAccentInsensitiveSearchTerms(value: string): string[] {
  const normalized = value.normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase();
  let terms = [''];

  for (const character of normalized) {
    const variants = [character, ...(TCG_SEARCH_ACCENT_VARIANTS[character] ?? [])];
    terms = [...new Set(terms.flatMap((term) => variants.map((variant) => `${term}${variant}`)))].slice(0, MAX_TCG_SEARCH_VARIANTS);
  }

  return terms;
}

type TCGSearchTermKind = 'name' | 'card-id' | 'collector-number' | 'set-id';

function getTCGSearchTerm(searchTerm: string): { kind: TCGSearchTermKind; values: string[] } {
  const trimmed = searchTerm.trim();
  const cardIdMatch = /\d/.test(trimmed) && /^[a-z0-9][a-z0-9._:-]*-[a-z0-9][a-z0-9._:-]*$/i.test(trimmed);
  if (cardIdMatch) {
    return {
      kind: 'card-id',
      values: [...new Set([trimmed, trimmed.toLowerCase(), trimmed.toUpperCase()])],
    };
  }

  const collectorNumberMatch = /^#?\s*(\d{1,4})(?:\s*\/\s*\d{1,4})?$/.exec(trimmed);
  if (collectorNumberMatch) {
    const printedNumber = collectorNumberMatch[1] ?? '';
    const unpaddedNumber = String(Number(printedNumber));
    return {
      kind: 'collector-number',
      values: [...new Set([
        printedNumber,
        unpaddedNumber,
        unpaddedNumber.padStart(2, '0'),
        unpaddedNumber.padStart(3, '0'),
      ])],
    };
  }

  // TCGdex set IDs are stable between locales. Treat compact codes such as
  // `sm9a` as a set lookup instead of a card-name search.
  if (/^[a-z][a-z0-9._-]*\d[a-z0-9._-]*$/i.test(trimmed)) {
    return {
      kind: 'set-id',
      values: [...new Set([trimmed, trimmed.toLowerCase(), trimmed.toUpperCase()])],
    };
  }

  return { kind: 'name', values: [trimmed] };
}

/**
 * Use the same unified market valuation helper as UI display components
 * so the value users see (Cardmarket EUR first, TCGplayer USD fallback) is
 * exactly the value that is filtered and sorted on. Mixing independent
 * sources/currencies here previously made "Price: High to Low" disagree with
 * the displayed prices.
 */
export function getMarketPrice(card: TCGCard): number | undefined {
  const value = getCardMarketValue(card);
  return value ? value.amount : undefined;
}

export function hasMarketPrice(card: TCGCard): boolean {
  return typeof getMarketPrice(card) === 'number';
}

function resolveRemoteSortField(sortBy: TCGCardSortField): string {
  switch (sortBy) {
    case 'id':
    case 'number':
      return 'number';
    case 'hp':
      return 'hp';
    case 'rarity':
      return 'rarity';
    case 'releaseDate':
    case 'updated':
    case 'marketPrice':
      return 'name';
    default:
      return 'name';
  }
}

export function buildCardQueryParams(filters: TCGCardFilters, page: number, limit: number) {
  const safePage = normalizeTcgPositiveInteger(page, 1);
  const safeLimit = normalizeTcgPositiveInteger(limit, 48);
  const params = new URLSearchParams();
  const searchTerm = filters.searchTerm?.trim();
  const selectedCategory = filters.selectedCategory ?? 'all';
  const selectedSet = filters.selectedSet?.trim();
  const sortBy: TCGCardSortField = filters.sortBy ?? 'name';
  const sortOrder: TCGCardSortOrder = filters.sortOrder ?? 'asc';
  const remoteSortField = resolveRemoteSortField(sortBy);
  const search = searchTerm ? getTCGSearchTerm(searchTerm) : undefined;

  params.set('pagination:page', String(safePage));
  params.set('pagination:itemsPerPage', String(safeLimit + 1));
  params.set('sort:field', remoteSortField);
  params.set('sort:order', sortOrder.toUpperCase());

  if (searchTerm && search) {
    if (search.kind === 'card-id') {
      params.set('id', `eq:${search.values.join('|')}`);
    } else if (search.kind === 'collector-number') {
      params.set('localId', `eq:${search.values.join('|')}`);
    } else if (search.kind === 'set-id' && !selectedSet) {
      params.set('set.id', `like:${search.values.join('|')}`);
    } else if (search.kind === 'set-id' && selectedSet) {
      const selectedSetMatchesQuery = search.values.some((value) => value.toLocaleLowerCase() === selectedSet.toLocaleLowerCase());
      if (!selectedSetMatchesQuery) params.set('name', `like:${getAccentInsensitiveSearchTerms(searchTerm).join('|')}`);
    } else if (search.kind === 'name') {
      params.set('name', `like:${getAccentInsensitiveSearchTerms(searchTerm).join('|')}`);
    }
  }

  if (selectedCategory !== 'all') {
    params.set('category', selectedCategory);
  }

  if (selectedSet) {
    params.set('set.id', `eq:${selectedSet}`);
  }

  if (filters.selectedTypes?.length) {
    params.set('types', filters.selectedTypes.join('|'));
  }

  if (filters.selectedPhase) {
    params.set('stage', `eq:${filters.selectedPhase}`);
  }

  if (filters.selectedTrainerTypes?.length) {
    params.set('trainerType', filters.selectedTrainerTypes.join('|'));
  }

  if (filters.selectedEnergyTypes?.length) {
    params.set('energyType', filters.selectedEnergyTypes.join('|'));
  }

  if (typeof filters.minHp === 'number') {
    params.append('hp', `gte:${filters.minHp}`);
  }

  if (typeof filters.maxHp === 'number') {
    params.append('hp', `lte:${filters.maxHp}`);
  }

  return params;
}

function matchesRarityFilter(card: TCGCard, selectedRarity: string): boolean {
  const rarityKey = getCanonicalTcgRarity(selectedRarity);
  const cardRarity = getCanonicalTcgRarity(card.rarity);

  if (rarityKey === 'promo') {
    return Boolean(card.variants?.wPromo) || cardRarity.includes('promo');
  }

  if (rarityKey === 'reverseholo') {
    return Boolean(card.variants?.reverse) || cardRarity.includes('reverseholo');
  }

  return cardRarity === rarityKey;
}

export function matchesTcgRarityFilter(card: TCGCard, selectedRarity: string): boolean {
  return matchesRarityFilter(card, selectedRarity);
}

export function mergeTcgCardPages(pages: TCGCard[][]): TCGCard[] {
  const seenIds = new Set<string>();
  const cards: TCGCard[] = [];

  for (const page of pages) {
    for (const card of page) {
      if (!card.id || seenIds.has(card.id)) continue;
      seenIds.add(card.id);
      cards.push(card);
    }
  }

  return cards;
}

function matchesTrainerType(card: TCGCard, selectedTypes: string[]): boolean {
  if (selectedTypes.length === 0) return true;
  const trainerType = normalizeFilterValue(card.trainerType ?? '');
  if (!trainerType) return false;
  return selectedTypes.some((type) => normalizeFilterValue(type) === trainerType);
}

function matchesEnergyType(card: TCGCard, selectedTypes: string[]): boolean {
  if (selectedTypes.length === 0) return true;
  const energyType = normalizeFilterValue(card.energyType ?? '');
  if (!energyType) return false;

  return selectedTypes.some((type) => {
    const normalizedType = normalizeFilterValue(type);
    if (normalizedType === 'basic') {
      return energyType === 'normal';
    }
    return normalizedType === energyType;
  });
}

export interface LocalFilterContext {
  ownedIds?: Set<string>;
  wishlistIds?: Set<string>;
}

export function cardMatchesLocalFilters(card: TCGCard, filters: TCGCardFilters, ctx?: LocalFilterContext): boolean {
  if (filters.selectedRarity && !matchesRarityFilter(card, filters.selectedRarity)) {
    return false;
  }

  if (!matchesTrainerType(card, filters.selectedTrainerTypes ?? [])) {
    return false;
  }

  if (!matchesEnergyType(card, filters.selectedEnergyTypes ?? [])) {
    return false;
  }

  if (filters.illustrator) {
    const illustrator = normalizeFilterValue(card.illustrator ?? '');
    if (!illustrator.includes(normalizeFilterValue(filters.illustrator))) {
      return false;
    }
  }

  if (filters.regulationMark) {
    if (normalizeFilterValue(card.regulationMark ?? '') !== normalizeFilterValue(filters.regulationMark)) {
      return false;
    }
  }

  if (filters.priceMin !== undefined || filters.priceMax !== undefined) {
    const marketPrice = getMarketPrice(card);
    if (typeof marketPrice !== 'number') return false;
    if (typeof filters.priceMin === 'number' && marketPrice < filters.priceMin) return false;
    if (typeof filters.priceMax === 'number' && marketPrice > filters.priceMax) return false;
  }

  if (filters.releaseStart || filters.releaseEnd) {
    const releaseDate = card.set?.releaseDate ? new Date(card.set.releaseDate).getTime() : undefined;
    if (typeof releaseDate !== 'number' || Number.isNaN(releaseDate)) return false;
    if (filters.releaseStart && releaseDate < new Date(filters.releaseStart).getTime()) return false;
    if (filters.releaseEnd && releaseDate > new Date(filters.releaseEnd).getTime()) return false;
  }

  if (filters.legalities?.length) {
    const legal = card.legal;
    const setLegalities = card.set?.legalities;
    const matches = filters.legalities.some((state) => {
      if (legal?.[state]) return true;
      if (setLegalities?.[state]) return true;
      return false;
    });
    if (!matches) return false;
  }

  if (filters.ownedState && filters.ownedState !== 'all' && ctx) {
    const isOwned = ctx.ownedIds?.has(card.id) ?? false;
    const isWishlisted = ctx.wishlistIds?.has(card.id) ?? false;
    switch (filters.ownedState) {
      case 'owned':
        if (!isOwned) return false;
        break;
      case 'wishlist':
        if (!isWishlisted) return false;
        break;
      case 'missing':
        if (isOwned) return false;
        break;
    }
  }

  return true;
}

/** Evaluate an exact ID match against catalog criteria; text and sorting do not filter it. */
export function matchesTCGCardSearchFilters(card: TCGCard, filters: TCGCardFilters, context?: LocalFilterContext): boolean {
  if (filters.selectedCategory && filters.selectedCategory !== 'all' && card.category !== filters.selectedCategory) return false;
  if (filters.selectedSet && card.set?.id !== filters.selectedSet) return false;
  if (filters.selectedTypes?.length && !filters.selectedTypes.some((type) => card.types?.includes(type))) return false;
  if (filters.selectedPhase && card.stage !== filters.selectedPhase) return false;
  if (filters.minHp !== undefined && (card.hp === undefined || card.hp < filters.minHp)) return false;
  if (filters.maxHp !== undefined && (card.hp === undefined || card.hp > filters.maxHp)) return false;
  return cardMatchesLocalFilters(card, filters, context);
}

export function stripLocalOnlyFilters(filters: TCGCardFilters): TCGCardFilters {
  return {
    ...filters,
    selectedRarity: null,
    selectedTrainerTypes: [],
    selectedEnergyTypes: [],
  };
}

export function serializeLocalOnlyFilters(filters: TCGCardFilters) {
  const selectedRarity = filters.selectedRarity ?? '';
  const selectedTrainerTypes = [...(filters.selectedTrainerTypes ?? [])].sort().join('|');
  const selectedEnergyTypes = [...(filters.selectedEnergyTypes ?? [])].sort().join('|');
  const illustrator = filters.illustrator ?? '';
  const regulationMark = filters.regulationMark ?? '';
  const priceRange = `${filters.priceMin ?? ''}:${filters.priceMax ?? ''}`;
  const releaseRange = `${filters.releaseStart ?? ''}:${filters.releaseEnd ?? ''}`;
  const legalities = [...(filters.legalities ?? [])].sort().join('|');
  const ownedState = filters.ownedState ?? 'all';

  return [selectedRarity, selectedTrainerTypes, selectedEnergyTypes, illustrator, regulationMark, priceRange, releaseRange, legalities, ownedState].join('::');
}

export function shouldHydrateForLocalFilters(card: TCGCard, filters: TCGCardFilters): boolean {
  if (filters.selectedRarity && !card.rarity && !card.variants) {
    return true;
  }

  if ((filters.selectedTrainerTypes?.length ?? 0) > 0 && !card.trainerType) {
    return true;
  }

  if ((filters.selectedEnergyTypes?.length ?? 0) > 0 && !card.energyType) {
    return true;
  }

  if (filters.illustrator && !card.illustrator) {
    return true;
  }

  if (filters.regulationMark && !card.regulationMark) {
    return true;
  }

  if ((filters.priceMin !== undefined || filters.priceMax !== undefined) && !hasMarketPrice(card)) {
    return true;
  }

  return false;
}

export function compareCards(a: TCGCard, b: TCGCard, sortBy: TCGCardSortField, sortOrder: TCGCardSortOrder) {
  const direction = sortOrder === 'desc' ? -1 : 1;
  let result = 0;

  switch (sortBy) {
    case 'id':
      result = compareStrings(a.id, b.id, true);
      break;
    case 'number':
      result = compareCollectorNumbers(a.localId, b.localId);
      break;
    case 'hp':
      result = (a.hp ?? -1) - (b.hp ?? -1);
      break;
    case 'rarity':
      result = compareStrings(a.rarity ?? '', b.rarity ?? '');
      break;
    case 'releaseDate':
      result = compareDates(a.set?.releaseDate, b.set?.releaseDate);
      break;
    case 'marketPrice':
      {
        const priceA = getMarketPrice(a);
        const priceB = getMarketPrice(b);
        if (priceA === undefined && priceB === undefined) return 0;
        if (priceA === undefined) return 1;
        if (priceB === undefined) return -1;
        result = priceA - priceB;
      }
      break;
    case 'updated':
      result = compareDates(a.updated, b.updated);
      break;
    case 'name':
    default:
      result = compareStrings(a.name, b.name);
      break;
  }

  return result * direction;
}

function compareStrings(a: string, b: string, numeric = false) {
  return numeric ? a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }) : a.localeCompare(b, undefined, { sensitivity: 'base' });
}

export function compareCollectorNumbers(a: string, b: string) {
  const valueA = parseCollectorNumber(a);
  const valueB = parseCollectorNumber(b);

  if (valueA !== valueB) {
    return valueA - valueB;
  }

  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

function parseCollectorNumber(value: string) {
  const normalized = value.trim();
  if (!normalized) return Number.POSITIVE_INFINITY;

  const match = normalized.match(/(\d+)/);
  if (!match) return Number.POSITIVE_INFINITY;

  return Number.parseInt(match[1], 10);
}

function compareDates(a?: string, b?: string) {
  const timeA = a ? new Date(a).getTime() : Number.NEGATIVE_INFINITY;
  const timeB = b ? new Date(b).getTime() : Number.NEGATIVE_INFINITY;
  return timeA - timeB;
}

/** Sort a Pokémon's TCG appearances from the newest expansion to the oldest. */
export function sortCardsByReleaseDate(cards: TCGCard[]): TCGCard[] {
  return [...cards].sort((a, b) => {
    const dateA = a.set?.releaseDate ? new Date(a.set.releaseDate).getTime() : Number.NEGATIVE_INFINITY;
    const dateB = b.set?.releaseDate ? new Date(b.set.releaseDate).getTime() : Number.NEGATIVE_INFINITY;
    const safeDateA = Number.isNaN(dateA) ? Number.NEGATIVE_INFINITY : dateA;
    const safeDateB = Number.isNaN(dateB) ? Number.NEGATIVE_INFINITY : dateB;

    if (safeDateA !== safeDateB) return safeDateB - safeDateA;
    return compareCollectorNumbers(a.localId, b.localId);
  });
}
