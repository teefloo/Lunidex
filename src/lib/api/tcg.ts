Warning: truncated output (original token count: 27888)
Total output lines: 2905

import axios from 'axios';
import axiosRetry from 'axios-retry';
import { attachAxiosSentryInstrumentation } from '@/lib/sentry-observability';
import { getCachedData, setCachedData } from './cache';
import { getBaseSpeciesName } from '@/lib/form-names';
import { getCachedTcgCardsOrThrow } from '@/lib/tcg-error-fallback';
import { isPokemonNameInCardTitle } from '@/lib/tcg-pokemon-association';
import { createMemoryCache } from './memory-cache';
import type {
  TCGCard,
  TCGCardAbility,
  TCGCardAttack,
  TCGCardCategoryFilter,
  TCGCardFilters,
  TCGCardSortField,
  TCGCardSortOrder,
  TCGCatalogPageResult,
  TCGCollectionCard,
  TCGCollectionSetSummary,
  TCGSetAlbumData,
  TCGSet,
  TCGFilterOptions,
  TCGCustomCollectionCard,
} from '@/types/tcg';
import { getCanonicalTcgRarity } from '@/lib/tcg-rarity';
import { isValidTcgCardId } from '@/lib/tcg-owned-cards';
import {
  DEFAULT_TCG_CARD_LANGUAGE,
  isTCGCardLanguage,
  normalizeTCGCardLanguage,
  type TCGCardLanguage,
} from '@/lib/tcg-language';
import {
  aggregateCollectionValueWithVariants,
  getCardMarketValue,
  getTCGValueInCurrency,
  toCollectionCard,
  type TCGCollectionValueGroup,
  type TCGCollectionValuation,
  type TCGOwnedVariant,
  type TCGCollectionValuationResult,
} from '@/lib/tcg-collection';
import {
  selectTopValuedCollectionCards,
  type TCGCollectionValuedCard,
} from '@/lib/tcg-collection-preview';
import type { TCGDisplayCurrency } from '@/lib/tcg-currency';
import { MAX_TCG_COLLECTION_PHYSICAL_CARDS } from '@primedex/core/lib/tcg-collections';
import { reportFallback, reportHttpFailure } from '@/lib/sentry-observability';
import { isTCGIllustratorCredit, normalizeTCGIllustratorIdentity } from '@/lib/tcg-illustrators';

const tcgClient = axios.create({
  baseURL: 'https://api.tcgdex.net/v2',
  timeout: 10000,
});

axiosRetry(tcgClient, {
  // One retry covers transient 429/network failures without multiplying a
  // failing card request into four upstream calls.
  retries: 1,
  retryDelay: axiosRetry.exponentialDelay,
  retryCondition: (error) => {
    return axiosRetry.isNetworkOrIdempotentRequestError(error) || error.response?.status === 429;
  },
});

attachAxiosSentryInstrumentation(tcgClient, { feature: 'tcg', service: 'tcgdex' });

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

const VISUAL_METADATA_CONCURRENCY = 8;
const POKEMON_CARD_PAGE_SIZE = 100;
const COLLECTION_CATALOG_TIMEOUT_MS = 10_000;
const COLLECTION_CATALOG_CLIENT_TIMEOUT_MS = 8_000;
const COLLECTION_CATALOG_TOTAL_CLIENT_TIMEOUT_MS = 12_000;
const COLLECTION_SET_CARDS_CLIENT_TIMEOUT_MS = 8_000;
const COLLECTION_SET_CARDS_FALLBACK_TIMEOUT_MS = 15_000;
const COLLECTION_ALBUM_TIMEOUT_MS = 15_000;
const COLLECTION_VALUE_CARD_TIMEOUT_MS = 4_000;
const COLLECTION_VALUE_CONCURRENCY = 6;
const COLLECTION_VALUE_MIN_TIMEOUT_MS = 45_000;
const COLLECTION_VALUE_MAX_TIMEOUT_MS = 90_000;
const COLLECTION_VALUE_BATCH_BUDGET_MS = 1_500;
const TCG_MEMORY_CACHE_TTL_MS = 10 * 60 * 1000;
const TCG_FAILURE_CACHE_TTL_MS = 30 * 1000;
const TCG_SET_FAILURE_CACHE_TTL_MS = TCG_FAILURE_CACHE_TTL_MS;
const tcgCardMemoryCache = createMemoryCache<TCGCard>({ maxEntries: 1024, ttlMs: TCG_MEMORY_CACHE_TTL_MS });
// Only the validated direct card-detail endpoint writes to this namespace.
// It must never share entries with interactive set-card summary fallbacks.
const TCG_CARD_PAGE_DETAIL_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const tcgCardPageDetailStaleCache = createMemoryCache<TCGCard>({
  maxEntries: 1024,
  ttlMs: TCG_CARD_PAGE_DETAIL_CACHE_TTL_MS,
});
// Metadata and the page can both request the same uncached detail. Keep a
// brief error cooldown so a failed metadata lookup does not immediately issue
// a duplicate upstream request while the same response is rendering.
const TCG_CARD_PAGE_DETAIL_FAILURE_TTL_MS = 500;
const tcgCardPageDetailFailureCache = createMemoryCache<{ error: unknown }>({
  maxEntries: 1024,
  ttlMs: TCG_CARD_PAGE_DETAIL_FAILURE_TTL_MS,
});
const tcgSetMemoryCache = createMemoryCache<TCGSet>({ maxEntries: 256, ttlMs: TCG_MEMORY_CACHE_TTL_MS });
const tcgSetCardsMemoryCache = createMemoryCache<TCGCard[]>({ maxEntries: 128, ttlMs: TCG_MEMORY_CACHE_TTL_MS });
// A short cooldown prevents a transient TCGdex outage or a hot invalid URL
// from multiplying into retries on every concurrent server render. Successful
// data still wins immediately through the normal caches once this expires.
type TcgResourceFailure = { error?: unknown };
const tcgCardFailureCache = createMemoryCache<TcgResourceFailure>({ maxEntries: 1024, ttlMs: TCG_FAILURE_CACHE_TTL_MS });
const tcgSetFailureCache = createMemoryCache<TcgResourceFailure>({ maxEntries: 256, ttlMs: TCG_FAILURE_CACHE_TTL_MS });
// Avoid retry storms during a short upstream outage while preserving normal
// retryability as soon as the provider has had time to recover.
const tcgSetCardsFailureCache = createMemoryCache<TcgResourceFailure>({ maxEntries: 128, ttlMs: TCG_SET_FAILURE_CACHE_TTL_MS });
const tcgAlbumMemoryCache = createMemoryCache<TCGSetAlbumData>({ maxEntries: 128, ttlMs: TCG_MEMORY_CACHE_TTL_MS });
const tcgCollectionCatalogMemoryCache = createMemoryCache<TCGCollectionSetSummary[]>({ maxEntries: 16, ttlMs: TCG_MEMORY_CACHE_TTL_MS });
const tcgAllSetsMemoryCache = createMemoryCache<TCGSet[]>({ maxEntries: 16, ttlMs: TCG_MEMORY_CACHE_TTL_MS });
const TCG_ILLUSTRATOR_INDEX_TTL_MS = 24 * 60 * 60 * 1000;
const tcgIllustratorIndexMemoryCache = createMemoryCache<string[]>({ maxEntries: 32, ttlMs: TCG_ILLUSTRATOR_INDEX_TTL_MS });
const tcgIllustratorCardsMemoryCache = createMemoryCache<TCGCard[]>({ maxEntries: 64, ttlMs: TCG_MEMORY_CACHE_TTL_MS });
const tcgFailureLogCache = createMemoryCache<boolean>({ maxEntries: 512, ttlMs: TCG_FAILURE_CACHE_TTL_MS });
const pendingTcgCardRequests = new Map<string, Promise<TCGCard | null>>();
const pendingTcgCardPageDetailRequests = new Map<string, Promise<TCGCard | null>>();
const pendingTcgSetCardsRequests = new Map<string, Promise<TCGCard[]>>();
const pendingTcgSetRequests = new Map<string, Promise<TCGSet | null>>();
const pendingTcgIllustratorIndexRequests = new Map<string, Promise<string[]>>();
const pendingTcgIllustratorCardsRequests = new Map<string, Promise<TCGCard[]>>();
export const TCG_COLLECTION_VALUATION_MAX_UNIQUE_CARDS = 600;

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

function getWithOptionalSignal<T>(url: string, signal?: AbortSignal) {
  return signal ? tcgClient.get<T>(url, { signal }) : tcgClient.get<T>(url);
}

/**
 * Share an identical uncancelled request while it is in flight. React.cache()
 * only deduplicates within one render, while these maps also cover concurrent
 * page, metadata, and OG requests handled by the same Fluid Compute instance.
 * Abortable callers deliberately bypass this helper so one cancelled browser
 * query cannot cancel another caller's work.
 */
function dedupeTcgRequest<T>(
  pendingRequests: Map<string, Promise<T>>,
  key: string,
  factory: () => Promise<T>,
): Promise<T> {
  const existing = pendingRequests.get(key);
  if (existing) return existing;

  const pending = Promise.resolve().then(factory);
  pendingRequests.set(key, pending);
  pending.then(
    () => {
      if (pendingRequests.get(key) === pending) pendingRequests.delete(key);
    },
    () => {
      if (pendingRequests.get(key) === pending) pendingRequests.delete(key);
    },
  );
  return pending;
}

function getTcgCardCacheKey(cardId: string, lang: string, localizedOnly = false): string {
  const languageKey = `tcg-card-v14-${cardId}-${resolveTcgLang(lang)}`;
  return localizedOnly ? `${languageKey}-localized-only` : languageKey;
}

function getTcgCardPageDetailCacheKey(cardId: string, lang: string): string {
  return `tcg-card-page-detail-v1-${cardId}-${resolveTcgLang(lang)}`;
}

function getTcgSetCardsCacheKey(setId: string, lang: string, localizedOnly = false): string {
  const languageKey = `tcg-set-cards-v7-${setId}-${resolveTcgLang(lang)}`;
  return localizedOnly ? `${languageKey}-localized-only` : languageKey;
}

function getTcgCardFailureCacheKey(cacheKey: string, options: GetTCGCardOptions): string {
  return `${cacheKey}:${options.allowEnglishFallback === false ? 'localized-only' : 'fallback'}:${options.requirePricing ? 'pricing' : 'standard'}`;
}

function logTcgUpstreamFailure(key: string, label: string, error: unknown): void {
  if (tcgFailureLogCache.get(key)) return;
  tcgFailureLogCache.set(key, true);
  // These errors are handled by stale/fallback data. Keep one short-lived
  // warning for diagnostics instead of emitting an error event per render.
  console.warn(`[TCG API] ${label}:`, error instanceof Error ? error.name : 'UnknownError');
}

function getTcgSetCacheKey(setId: string, lang: string): string {
  return `tcg-set-v10-${setId}-${resolveTcgLang(lang)}`;
}

function getCardSetId(cardId: string): string | null {
  const separatorIndex = cardId.lastIndexOf('-');
  return separatorIndex > 0 ? cardId.slice(0, separatorIndex) : null;
}

function createCollectionRequestSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
}

function getCollectionSetCatalogCacheKey(language: string): string {
  return `tcg-collection-set-catalog-v3-${resolveTcgLang(language)}`;
}

function throwIfAborted(signal?: AbortSignal) {
  if (!signal?.aborted) return;
  throw signal.reason ?? new DOMException('Aborted', 'AbortError');
}

function isNotFoundResponse(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('response' in error)) return false;

  const response = (error as { response?: unknown }).response;
  return Boolean(
    response
      && typeof response === 'object'
      && 'status' in response
      && response.status === 404,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fixTcgdexImageUrl(url: string | undefined | null): string | undefined {
  if (!url) return undefined;
  if (url.endsWith('.png') || url.endsWith('.jpg') || url.endsWith('.webp') || url.endsWith('.svg')) return url;
  // Card image paths (e.g. /en/sv/sv03/001) resolve without an extension on tcgdex.net.
  // Logo/symbol paths (ending in /logo or /symbol) require .png to return the actual image.
  if (url.includes('tcgdex.net') && !url.endsWith('/logo') && !url.endsWith('/symbol')) return url;
  return `${url}.png`;
}

function localizeTcgdexAssetUrl(url: string | undefined, lang: string): string | undefined {
  if (!url) return url;

  try {
    const parsed = new URL(url);
    if (parsed.hostname !== 'assets.tcgdex.net' && parsed.hostname !== 'images.tcgdex.net') return url;

    const segments = parsed.pathname.split('/');
    const languageIndex = 1;
    if (!/^[a-z]{2}(?:-[a-z]{2})?$/.test(segments[languageIndex] ?? '')) return url;

    segments[languageIndex] = lang;
    parsed.pathname = segments.join('/');
    return parsed.toString();
  } catch {
    return url;
  }
}

function normaliseSet(raw: RawSet, lang = 'en'): TCGSet {
  const fromCardCount = typeof raw.cardCount?.total === 'number' ? raw.cardCount.total : undefined;
  const fromTotalCards = typeof raw.totalCards === 'number' ? raw.totalCards : undefined;
  const count = fromCardCount ?? fromTotalCards ?? 0;

  return {
    id: raw.id,
    name: raw.name,
    serie: raw.serie,
    logo: localizeTcgdexAssetUrl(fixTcgdexImageUrl(raw.logo), lang),
    symbol: localizeTcgdexAssetUrl(fixTcgdexImageUrl(raw.symbol), lang),
    releaseDate: raw.releaseDate,
    cardCount: raw.cardCount as TCGSet['cardCount'],
    totalCards: count,
    legalities: raw.legalities,
  };
}

function normaliseAttack(attack: TCGCardAttack): TCGCardAttack {
  return {
    ...attack,
    effect: attack.effect ?? attack.text,
    text: attack.text ?? attack.effect,
  };
}

function normaliseAbility(ability: TCGCardAbility): TCGCardAbility {
  return {
    ...ability,
    effect: ability.effect ?? ability.text,
    text: ability.text ?? ability.effect,
  };
}

function normaliseCard(card: TCGCard, lang = 'en'): TCGCard {
  return {
    ...card,
    image: localizeTcgdexAssetUrl(fixTcgdexImageUrl(card.image), lang),
    imageUrl: localizeTcgdexAssetUrl(fixTcgdexImageUrl(card.imageUrl), lang),
    category: normaliseCardCategory(card.category),
    source: card.source ?? 'TCGames',
    effect: card.effect ?? card.flavorText ?? card.description,
    description: card.description ?? card.flavorText,
    flavorText: card.flavorText ?? card.description,
    retreat: card.retreat ?? card.retreatCost,
    retreatCost: card.retreatCost ?? card.retreat,
    attacks: card.attacks?.map(normaliseAttack),
    abilities: Array.isArray(card.abilities)
      ? card.abilities.map(normaliseAbility)
      : card.abilities
        ? normaliseAbility(card.abilities)
        : card.abilities,
  };
}

async function resolveCardImage(card: TCGCard, lang: string, signal?: AbortSignal): Promise<TCGCard> {
  if (card.image || card.imageUrl) return card;

  const setId = card.set?.id ?? card.id.split('-')[0];
  const idLocalId = card.id.startsWith(`${setId}-`) ? card.id.slice(setId.length + 1) : undefined;
  const localId = idLocalId || card.localId || card.number;
  if (!setId || !localId) return card;

  throwIfAborted(signal);
  const set = await getSetById(setId, lang);
  throwIfAborted(signal);

  // Some legacy TCGdex sets expose neither artwork nor a card image. Do not
  // synthesize a URL for those sets: the asset host returns HTML 404s, which
  // browsers block as cross-origin image responses.
  if (!set?.logo && !set?.symbol) return card;

  const serieId = set?.serie?.id;
  if (!serieId) return card;

  return {
    ...card,
    image: undefined,
    imageUrl: `https://assets.tcgdex.net/${lang}/${serieId}/${setId}/${encodeURIComponent(localId)}`,
  };
}

function normaliseCardCategory(category: TCGCard['category']): TCGCard['category'] {
  const normalized = normalizeFilterValue(category ?? '');

  if (normalized === 'pokemon') return 'Pokemon';
  if (normalized === 'trainer' || normalized === 'dresseur') return 'Trainer';
  if (normalized === 'energy' || normalized === 'energie') return 'Energy';

  return category;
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

function buildCardQueryParams(filters: TCGCardFilters, page: number, limit: number) {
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

function normalizeFilterValue(value: string) {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2019\u2018\u201C\u201D`]/g, "'")
    .replace(/[^a-z0-9']+/g, '');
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

async function fetchAllCardSearchPages(
  filters: TCGCardFilters,
  lang: string,
  pageSize = POKEMON_CARD_PAGE_SIZE,
): Promise<TCGCard[]> {
  const pages: TCGCard[][] = [];
  let page = 1;
  let previousPageSignature = '';

  while (true) {
    // TCGdex documents a default page size of 100. Request exactly that
    // amount and continue when a full page is returned, including when the
    // service caps a larger requested page size.
    const query = buildCardQueryParams(filters, page, pageSize - 1).toString();
    const { data } = await tcgClient.get<TCGCard[]>(`/${lang}/cards?${query}`);
    if (!Array.isArray(data)) {
      reportFallback('invalid-response', { feature: 'tcg', service: 'tcgdex', operation: 'card-search-pages' });
      throw new Error('Invalid TCGdex card search response');
    }
    const pageCards = Array.isArray(data) ? data.map((card) => normaliseCard(card, lang)) : [];
    const pageSignature = pageCards.map((card) => card.id).join('|');

    if (pageSignature && pageSignature === previousPageSignature) {
      break;
    }

    pages.push(pageCards);
    if (pageCards.length < pageSize) {
      break;
    }

    previousPageSignature = pageSignature;
    page += 1;
  }

  return mergeTcgCardPages(pages);
}

function matchesTrainerType(card: TCGCard, selectedTypes: string[]): boolean {
  if (selectedTypes.length === 0) return true;
  const trainerType = normalizeFilterValue(card.trainerType ?? '');
  if (!trainerType) return false;
  return selectedTypes.some((type) => normalizeFilterValue(type) === trainerType);
}

function matchesEnergyType(card: TCGCard, selectedTypes: string[]): boole…15888 tokens truncated… }

    if (sortedSets.length > 0 || !cachedSets?.length) {
      if (sortedSets.length > 0) tcgAllSetsMemoryCache.set(cacheKey, sortedSets);
      await setCachedData(cacheKey, sortedSets);
    }
    const result = sortedSets.length > 0 ? sortedSets : (cachedSets ?? []);
    if (result.length > 0) tcgAllSetsMemoryCache.set(cacheKey, result);
    return result;
  } catch (error) {
    logTcgUpstreamFailure(`all-sets:${cacheKey}`, 'Error fetching all sets', error);
    if (!allowStaleFallback) throw error;
    const fallbackSets = cachedSets ?? (await getCachedData<TCGSet[]>(cacheKey, true));
    if (fallbackSets?.length) tcgAllSetsMemoryCache.set(cacheKey, fallbackSets);
    return fallbackSets ?? [];
  }
};

/** Fetch the language-specific list of illustrator credits from TCGdex. */
export const getTCGIllustrators = async (lang = 'en', signal?: AbortSignal): Promise<string[]> => {
  const tcgLang = resolveTcgLang(lang);
  const cacheKey = `tcg-illustrators-${tcgLang}`;
  const cached = tcgIllustratorIndexMemoryCache.get(cacheKey);
  if (cached) return cached;

  const fetchIndex = async () => {
    const inFlightCached = tcgIllustratorIndexMemoryCache.get(cacheKey);
    if (inFlightCached) return inFlightCached;

    const { data } = await getWithOptionalSignal<unknown>(`/${tcgLang}/illustrators`, signal);
    if (!Array.isArray(data) || data.some((name) => typeof name !== 'string')) {
      reportFallback('invalid-response', { feature: 'tcg', service: 'tcgdex', operation: 'illustrator-index' });
      throw new Error('Invalid TCGdex illustrator index response');
    }

    const names = [...new Set(data.filter(isTCGIllustratorCredit))];
    tcgIllustratorIndexMemoryCache.set(cacheKey, names);
    return names;
  };

  return signal ? fetchIndex() : dedupeTcgRequest(pendingTcgIllustratorIndexRequests, cacheKey, fetchIndex);
};

/** Fetch card summaries carrying the exact illustrator credit requested. */
export const getTCGIllustratorCards = async (
  illustrator: string,
  lang = 'en',
  signal?: AbortSignal,
): Promise<TCGCard[]> => {
  if (!isTCGIllustratorCredit(illustrator)) return [];

  const tcgLang = resolveTcgLang(lang);
  const identity = normalizeTCGIllustratorIdentity(illustrator);
  const exactCredit = illustrator.trim();
  const cacheKey = `tcg-illustrator-cards-${tcgLang}-${encodeURIComponent(exactCredit)}`;
  const cached = tcgIllustratorCardsMemoryCache.get(cacheKey);
  if (cached) return cached;

  const fetchCards = async () => {
    const inFlightCached = tcgIllustratorCardsMemoryCache.get(cacheKey);
    if (inFlightCached) return inFlightCached;

    const { data } = await getWithOptionalSignal<unknown>(
      `/${tcgLang}/illustrators/${encodeURIComponent(exactCredit)}`,
      signal,
    );
    if (!isRecord(data) || typeof data.name !== 'string'
      || normalizeTCGIllustratorIdentity(data.name) !== identity || !Array.isArray(data.cards)) {
      reportFallback('invalid-response', { feature: 'tcg', service: 'tcgdex', operation: 'illustrator-cards' });
      throw new Error('Invalid TCGdex illustrator cards response');
    }

    const cards: TCGCard[] = [];
    for (const item of data.cards) {
      if (!isRecord(item) || typeof item.id !== 'string' || !isValidTcgCardId(item.id)
        || typeof item.name !== 'string' || !item.name.trim()
        || (item.localId != null && typeof item.localId !== 'string')
        || (item.image != null && typeof item.image !== 'string')) {
        reportFallback('invalid-response', { feature: 'tcg', service: 'tcgdex', operation: 'illustrator-card-summary' });
        throw new Error('Invalid TCGdex illustrator card summary');
      }

      cards.push(normaliseCard({
        id: item.id,
        name: item.name,
        illustrator: illustrator.trim(),
        localId: (typeof item.localId === 'string' && item.localId) || item.id.slice(item.id.lastIndexOf('-') + 1),
        image: typeof item.image === 'string' ? item.image : undefined,
      }, tcgLang));
    }

    tcgIllustratorCardsMemoryCache.set(cacheKey, cards);
    return cards;
  };

  return signal ? fetchCards() : dedupeTcgRequest(pendingTcgIllustratorCardsRequests, cacheKey, fetchCards);
};

/**
 * Fetch set details by ID.
 */
async function getSetByIdUncached(setId: string, lang = 'en'): Promise<TCGSet | null> {
  const tcgLang = resolveTcgLang(lang);
  const cacheKey = getTcgSetCacheKey(setId, tcgLang);
  const memoryCached = tcgSetMemoryCache.get(cacheKey);
  if (memoryCached) return memoryCached;

  try {
    const cached = await getCachedData<TCGSet>(cacheKey);
    if (cached) {
      tcgSetMemoryCache.set(cacheKey, cached);
      return cached;
    }

    const failure = tcgSetFailureCache.get(cacheKey);
    if (failure) {
      const staleSet = await getCachedData<TCGSet>(cacheKey, true);
      if (staleSet) {
        tcgSetMemoryCache.set(cacheKey, staleSet);
        return staleSet;
      }
      if ('error' in failure) throw failure.error;
      if (tcgLang !== 'en') return getSetById(setId, 'en');
      return null;
    }

    const { data } = await tcgClient.get<RawSet>(`/${tcgLang}/sets/${setId}`);
    if (!isRawSetBrief(data)) {
      reportFallback('invalid-response', { feature: 'tcg', service: 'tcgdex', operation: 'set-detail' });
      throw new Error('Invalid TCGdex set response');
    }
    const set = normaliseSet(data, tcgLang);
    tcgSetMemoryCache.set(cacheKey, set);
    await setCachedData(cacheKey, set);
    return set;
  } catch (error) {
    const staleSet = await getCachedData<TCGSet>(cacheKey, true);
    if (staleSet) {
      tcgSetFailureCache.set(cacheKey, {});
      tcgSetMemoryCache.set(cacheKey, staleSet);
      return staleSet;
    }

    if (tcgLang !== 'en') {
      try {
        const englishSet = await getSetById(setId, 'en');
        if (englishSet) {
          tcgSetMemoryCache.set(cacheKey, englishSet);
          await setCachedData(cacheKey, englishSet);
          return englishSet;
        }
      } catch (fallbackError) {
        // A network or upstream failure is temporary. Throwing keeps Next's
        // persistent cache from storing it as a missing set for an hour.
        tcgSetFailureCache.set(cacheKey, { error: fallbackError });
        logTcgUpstreamFailure(`set:${cacheKey}:fallback`, `Error fetching fallback set ${setId}`, fallbackError);
        throw fallbackError;
      }
    }

    if (isNotFoundResponse(error)) {
      tcgSetFailureCache.set(cacheKey, {});
      return null;
    }

    // Only a confirmed 404 means the identifier is absent. Other failures
    // must remain retryable instead of being cached as a route-level 404.
    tcgSetFailureCache.set(cacheKey, { error });
    logTcgUpstreamFailure(`set:${cacheKey}`, `Error fetching set ${setId}`, error);
    throw error;
  }
}

export const getSetById = async (setId: string, lang = 'en'): Promise<TCGSet | null> => {
  const requestKey = getTcgSetCacheKey(setId, lang);
  return dedupeTcgRequest(pendingTcgSetRequests, requestKey, () =>
    getSetByIdUncached(setId, lang));
};

/**
 * Search for cards with filters and pagination.
 * When fetchAll is true, ignores pagination and returns all matching cards.
 */
export const searchCards = async (
  filters: TCGCardFilters,
  lang = 'en',
  page = 1,
  limit = 48,
  signal?: AbortSignal,
  ownedIds?: Set<string>,
  wishlistIds?: Set<string>,
  fetchAll = false,
  options: { allowEnglishFallback?: boolean } = {},
): Promise<TCGCatalogPageResult> => {
  const tcgLang = resolveTcgLang(lang);
  const safePage = normalizeTcgPositiveInteger(page, 1);
  const safeLimit = normalizeTcgPositiveInteger(limit, 48);
  const queryFilters = stripLocalOnlyFilters(filters);
  const query = buildCardQueryParams(queryFilters, safePage, safeLimit).toString();
  const hasLocalOnlyFilters =
    Boolean(filters.selectedRarity) ||
    Boolean(filters.selectedTrainerTypes?.length) ||
    Boolean(filters.selectedEnergyTypes?.length) ||
    Boolean(filters.illustrator) ||
    Boolean(filters.regulationMark) ||
    Boolean(filters.priceMin !== undefined || filters.priceMax !== undefined) ||
    Boolean(filters.releaseStart || filters.releaseEnd) ||
    Boolean(filters.legalities?.length) ||
    Boolean(filters.ownedState && filters.ownedState !== 'all');
  const sortBy = filters.sortBy ?? 'name';
  const sortOrder = filters.sortOrder ?? 'asc';
  const requiresPriceHydration = sortBy === 'marketPrice';
  const requiresLocalSorting = !['name', 'id', 'hp', 'rarity'].includes(sortBy);
  // `number`, `id`, and `marketPrice` cannot be ordered remotely: the list
  // endpoint carries no pricing, so price sorts must hydrate and rank the
  // complete result set (bounded by MAX_REMOTE_PAGES) — ranking only the first
  // alphabetically-ordered pages would silently drop expensive cards that sit
  // deeper in the set.
  const requiresFullDatasetSort = sortBy === 'number' || sortBy === 'id' || sortBy === 'marketPrice';
  const dependsOnLocalOwnership = Boolean(filters.ownedState && filters.ownedState !== 'all');
  const cacheKey = fetchAll
    ? `tcg-catalog-all-v14-${tcgLang}-${query}-${serializeLocalOnlyFilters(filters)}-${sortBy}-${sortOrder}`
    : `tcg-catalog-v14-${tcgLang}-${query}-p${safePage}-l${safeLimit}-local-${serializeLocalOnlyFilters(filters)}-${sortBy}-${sortOrder}`;

  const searchCacheKey = options.allowEnglishFallback === false ? `${cacheKey}-localized-only` : cacheKey;

  try {
    if (!dependsOnLocalOwnership) {
      const cached = await getCachedData<TCGCatalogPageResult>(searchCacheKey);
      if (cached) return cached;
    }

    if (!hasLocalOnlyFilters && !requiresLocalSorting && !requiresFullDatasetSort) {
      if (fetchAll) {
        const ALL_PAGE_SIZE = 100;
        const allCards: TCGCard[] = [];
        let remotePage = 1;
        let hasMoreRemote = true;

        while (hasMoreRemote) {
          const pageQuery = buildCardQueryParams(queryFilters, remotePage, ALL_PAGE_SIZE - 1).toString();
          const { data } = await getWithOptionalSignal<TCGCard[]>(`/${tcgLang}/cards?${pageQuery}`, signal);
          throwIfAborted(signal);
          if (!Array.isArray(data)) {
            reportFallback('invalid-response', { feature: 'tcg', service: 'tcgdex', operation: 'card-search-all' });
            throw new Error('Invalid TCGdex card search response');
          }
          const normalized = Array.isArray(data) ? data.map((card) => normaliseCard(card, tcgLang)) : [];
          allCards.push(...normalized);
          hasMoreRemote = normalized.length === ALL_PAGE_SIZE;
          remotePage += 1;
        }

        const sorted = [...allCards].sort((a, b) => compareCards(a, b, sortBy, sortOrder));
        const pageCards = await hydrateCardsForVisualEffects(sorted, tcgLang, signal, options);
        const result = { cards: pageCards, hasMore: false };

        if (!dependsOnLocalOwnership) await setCachedData(searchCacheKey, result);
        return result;
      }

      const { data } = await getWithOptionalSignal<TCGCard[]>(`/${tcgLang}/cards?${query}`, signal);
      throwIfAborted(signal);
      if (!Array.isArray(data)) {
        reportFallback('invalid-response', { feature: 'tcg', service: 'tcgdex', operation: 'card-search-page' });
        throw new Error('Invalid TCGdex card search response');
      }
      const normalized = Array.isArray(data) ? data.map((card) => normaliseCard(card, tcgLang)) : [];
      const sorted = [...normalized].sort((a, b) => compareCards(a, b, filters.sortBy ?? 'name', filters.sortOrder ?? 'asc'));
      const pageCards = await hydrateCardsForVisualEffects(sorted.slice(0, safeLimit), tcgLang, signal, options);
      const result = {
        cards: pageCards,
        hasMore: Array.isArray(data) ? data.length > safeLimit : false,
      };

      if (!dependsOnLocalOwnership) await setCachedData(searchCacheKey, result);
      return result;
    }

    const cards: TCGCard[] = [];
    let remotePage = 1;
    let hasMoreRemote = true;
    const targetCount = fetchAll ? Number.POSITIVE_INFINITY : safePage * safeLimit + 1;
    const MAX_REMOTE_PAGES = fetchAll ? Number.POSITIVE_INFINITY : 30;

    while (hasMoreRemote && (requiresFullDatasetSort || cards.length < targetCount) && remotePage <= MAX_REMOTE_PAGES) {
      const pageQuery = buildCardQueryParams(queryFilters, remotePage, safeLimit).toString();
      const { data } = await getWithOptionalSignal<TCGCard[]>(`/${tcgLang}/cards?${pageQuery}`, signal);
      throwIfAborted(signal);
      if (!Array.isArray(data)) {
        reportFallback('invalid-response', { feature: 'tcg', service: 'tcgdex', operation: 'card-search-filtered' });
        throw new Error('Invalid TCGdex card search response');
      }
      const normalized = Array.isArray(data) ? data.map((card) => normaliseCard(card, tcgLang)) : [];
      const hydrated = hasLocalOnlyFilters || requiresPriceHydration
        ? await mapWithConcurrency(normalized, VISUAL_METADATA_CONCURRENCY, async (card) => {
              if (!requiresPriceHydration && !shouldHydrateForLocalFilters(card, filters)) {
                return card;
              }

              const fullCard = await getTCGCard(card.id, tcgLang, signal, options);
              return fullCard ?? card;
            })
        : normalized;
      const filterCtx: LocalFilterContext | undefined = (ownedIds || wishlistIds) ? { ownedIds, wishlistIds } : undefined;
      const pageCards = hydrated.filter((card) => cardMatchesLocalFilters(card, filters, filterCtx));
      cards.push(...pageCards);
      hasMoreRemote = Array.isArray(data) ? data.length > safeLimit : false;
      remotePage += 1;
    }

    const sortedCards = [...cards].sort((a, b) => compareCards(a, b, sortBy, sortOrder));
    const pageCards = fetchAll
      ? await hydrateCardsForVisualEffects(sortedCards, tcgLang, signal, options)
      : await hydrateCardsForVisualEffects(sortedCards.slice((page - 1) * limit, (page - 1) * limit + safeLimit), tcgLang, signal, options);
    const result = {
      cards: pageCards,
      hasMore: fetchAll ? false : hasMoreRemote || sortedCards.length > (page - 1) * limit + safeLimit,
    };

    if (!dependsOnLocalOwnership) await setCachedData(searchCacheKey, result);
    return result;
  } catch (error) {
    if (signal?.aborted) throw error;
    logTcgUpstreamFailure(`search:${cacheKey}`, 'Error in searchCards', error);
    const staleCached = dependsOnLocalOwnership
      ? null
      : await getCachedData<TCGCatalogPageResult>(searchCacheKey, true);
    if (staleCached) return staleCached;
    throw error;
  }
};

/**
 * Fetch available filter options for the catalog.
 */
export const getFilterOptions = async (lang = 'en'): Promise<TCGFilterOptions> => {
  const tcgLang = resolveTcgLang(lang);
  const cacheKey = `tcg-filter-options-v8-${tcgLang}`;
  const cached = await getCachedData<TCGFilterOptions>(cacheKey);

  try {
    // The picker needs names, counts and release order. Probing every set's
    // detail endpoint here adds hundreds of requests to a cold mobile visit.
    // The compact catalog already supplies an authoritative releaseRank;
    // card availability is checked when the selected set is opened.
    const sets = await getCollectionSetCatalog(tcgLang);
    const options: TCGFilterOptions = {
      categories: cached?.categories ?? TCG_CARD_CATEGORIES,
      sets,
      pokemonTypes: cached?.pokemonTypes ?? TCG_POKEMON_TYPES,
      trainerTypes: cached?.trainerTypes ?? TCG_TRAINER_TYPES,
      energyTypes: cached?.energyTypes ?? TCG_ENERGY_TYPES,
      stages: cached?.stages ?? TCG_POKEMON_STAGES,
      rarities: cached?.rarities ?? TCG_GLOBAL_RARITIES,
    };

    await setCachedData(cacheKey, options);
    return options;
  } catch (error) {
    logTcgUpstreamFailure(`filter-options:${cacheKey}`, 'Error fetching filter options', error);
    return (
      cached ?? (await getCachedData<TCGFilterOptions>(cacheKey, true)) ?? {
        categories: TCG_CARD_CATEGORIES,
        sets: [],
        pokemonTypes: TCG_POKEMON_TYPES,
        trainerTypes: TCG_TRAINER_TYPES,
        energyTypes: TCG_ENERGY_TYPES,
        stages: TCG_POKEMON_STAGES,
        rarities: TCG_GLOBAL_RARITIES,
      }
    );
  }
};

/**
 * Returns the unique rarities present in a given set, sorted alphabetically.
 * The set listing endpoint omits rarity, so we sample individual card details.
 */
export const getRaritiesForSet = async (setId: string, lang = 'en'): Promise<string[]> => {
  const tcgLang = resolveTcgLang(lang);
    const cacheKey = `tcg-rarities-v5-${setId}-${tcgLang}`;

  try {
    const cached = await getCachedData<string[]>(cacheKey);
    if (cached) return cached;

    const summaries = await getCardsBySet(setId, tcgLang);
    if (summaries.length === 0) return [];

    const summaryRarities = [...new Set(summaries.map((card) => card.rarity).filter((rarity): rarity is string => Boolean(rarity)))].sort((a, b) => a.localeCompare(b));
    if (summaryRarities.length > 0) {
      await setCachedData(cacheKey, summaryRarities);
      return summaryRarities;
    }

    const total = summaries.length;
    const sampleSize = Math.min(total, 40);
    const step = total / sampleSize;
    const sampledIndices = new Set<number>();
    for (let i = 0; i < sampleSize; i++) {
      sampledIndices.add(Math.min(Math.floor(i * step), total - 1));
    }
    for (let i = Math.max(0, total - 10); i < total; i++) {
      sampledIndices.add(i);
    }

    const sampledIds = [...sampledIndices].map((index) => summaries[index].id);
    const details = await mapWithConcurrency(sampledIds, 4, (id) =>
      getTCGCard(id, tcgLang).catch(() => null),
    );

    const raritySet = new Set<string>();
    for (const card of details) {
      if (card?.rarity) raritySet.add(card.rarity);
    }

    const rarities = [...raritySet].sort((a, b) => a.localeCompare(b));
    await setCachedData(cacheKey, rarities);
    return rarities;
  } catch (error) {
    logTcgUpstreamFailure(`rarities:${cacheKey}`, `Error fetching rarities for set ${setId}`, error);
    return (await getCachedData<string[]>(cacheKey, true)) || [];
  }
};

/**
 * Fetch card summaries by Pokémon name in the requested TCGdex language.
 *
 * TCGdex does not always index a localized card under the translated Pokémon
 * name. When that happens, use the English index only to discover stable card
 * IDs, then hydrate each card from the requested locale. This keeps the card
 * artwork and printed text in the same language as the page.
 *
 * The localized search endpoint already provides the identity and image needed
 * by the grid. Detail hydration is only used when the localized index cannot
 * find the Pokémon, so the English index can be used for IDs without leaking
 * English card payloads into the localized grid.
 */
export const getPokemonCards = async (
  pokemonName: string,
  lang = 'en',
  englishName?: string,
): Promise<TCGCard[]> => {
  const tcgLang = resolveTcgLang(lang);
  const cacheKey = `tcg-pokemon-cards-v15-${tcgLang}-${pokemonName}`;
  const baseEnglishName = englishName ? getBaseSpeciesName(englishName) : undefined;
  const associationNames = [...new Set([pokemonName, englishName, baseEnglishName]
    .filter((name): name is string => Boolean(name?.trim())))];

  try {
    const cached = await getCachedData<TCGCard[]>(cacheKey);
    if (cached) return sortCardsByReleaseDate(cached);

    const searchFilters: TCGCardFilters = {
      selectedCategory: 'Pokemon',
      searchTerm: pokemonName,
      sortBy: 'name',
      sortOrder: 'asc',
    };

    const searchTerms = [pokemonName];
    const englishSearchName = baseEnglishName || englishName;
    if (englishSearchName && englishSearchName.trim().toLowerCase() !== pokemonName.trim().toLowerCase()) {
      searchTerms.push(englishSearchName);
    }

    let cards: TCGCard[] = [];
    for (const searchTerm of searchTerms) {
      const searchResults = await fetchAllCardSearchPages({ ...searchFilters, searchTerm }, tcgLang);
      cards = searchResults.filter((card) => isPokemonNameInCardTitle(card.name, associationNames));
      if (cards.length > 0) break;
    }

    if (cards.length === 0 && tcgLang !== 'en' && englishName) {
      const englishSummaries = (await fetchAllCardSearchPages({
        ...searchFilters,
        searchTerm: englishSearchName || englishName,
      }, 'en')).filter((card) => isPokemonNameInCardTitle(card.name, associationNames));
      const candidateIds = new Set(englishSummaries.map((card) => card.id.toLowerCase()));
      const setIds = [...new Set(englishSummaries
        .map((card) => card.set?.id ?? getCardSetId(card.id))
        .filter((setId): setId is string => Boolean(setId)))];
      const localizedSetCards = await mapWithConcurrency(
        setIds,
        VISUAL_METADATA_CONCURRENCY,
        (setId) => getCardsBySet(setId, tcgLang, undefined, { allowEnglishFallback: false }),
      );

      // Do not put an English card into a localized page when TCGdex has no
      // localized detail for that card. Showing fewer cards is preferable to
      // silently mixing languages in the same grid. Hydrate by distinct set
      // so a search result with many cards does not issue one detail request
      // for every candidate.
      cards = localizedSetCards.flat().filter((card) => candidateIds.has(card.id.toLowerCase()));
    }

    const cardsWithSetMetadata = await attachPokemonCardSetMetadata(cards, tcgLang);
    const sorted = sortCardsByReleaseDate(cardsWithSetMetadata);
    await setCachedData(cacheKey, sorted);
    return sorted;
  } catch (error) {
    logTcgUpstreamFailure(`pokemon-cards:${cacheKey}`, `Error fetching cards for ${pokemonName}`, error);
    const staleCached = await getCachedData<TCGCard[]>(cacheKey, true);
    return sortCardsByReleaseDate(getCachedTcgCardsOrThrow(staleCached, error));
  }
};

async function attachPokemonCardSetMetadata(cards: TCGCard[], lang: string): Promise<TCGCard[]> {
  const setIds = [...new Set(cards
    .filter((card) => !card.set?.name)
    .map((card) => card.set?.id ?? getCardSetId(card.id))
    .filter((setId): setId is string => Boolean(setId)))];

  const setResults = await mapWithConcurrency(setIds, VISUAL_METADATA_CONCURRENCY, async (setId) => {
    try {
      return [setId, await getSetById(setId, lang)] as const;
    } catch {
      // A missing set label should not make otherwise valid card results unusable.
      return [setId, null] as const;
    }
  });
  const setsById = new Map(setResults.filter(
    (result): result is readonly [string, TCGSet] => result[1] !== null,
  ));

  return cards.map((card) => {
    if (card.set?.name) return card;

    const setId = card.set?.id ?? getCardSetId(card.id);
    if (!setId) return card;

    const set = setsById.get(setId);
    if (!set) return card;

    return {
      ...card,
      set: {
        ...set,
        ...card.set,
        id: setId,
        name: set.name,
      },
    };
  });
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

interface RawSet {
  id: string;
  name: string;
  logo?: string;
  symbol?: string;
  releaseDate?: string;
  serie?: { id: string; name: string };
  cardCount?: { total?: number; official?: number };
  totalCards?: number;
  legalities?: { unlimited?: string; standard?: string; expanded?: string };
  cards?: TCGCard[];
}

export { buildCardQueryParams };
