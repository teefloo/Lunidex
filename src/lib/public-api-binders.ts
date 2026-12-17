import { randomUUID } from 'node:crypto';
import {
  countPhysicalTCGCards,
  decodeTCGCollectionCardKey,
  deriveTCGOwnedCardIds,
  encodeTCGCollectionKey,
  getTCGCollectionCardQuantity,
  MAX_TCG_COLLECTION_PHYSICAL_CARDS,
  normalizeTCGCollectionCardKeys,
  normalizeTCGCollectionKeys,
  setTCGCollectionVariantQuantity,
  TCG_PHYSICAL_VARIANTS,
  type TCGCollectionVariant,
} from '@primedex/core/lib/tcg-collections';
import {
  addTCGCustomCollectionCard,
  createTCGCustomCollection,
  editTCGCustomCollection,
  getTCGCustomCollectionCardIdentity,
  getTCGCustomCollectionGridDimensions,
  getTCGCustomCollectionLayout,
  getTCGCustomCollectionLayoutCardCount,
  getTCGCustomCollectionLayoutCardIndex,
  getTCGCustomCollectionLayoutPage,
  isTCGCustomCollectionLayoutWithinSyncBudget,
  moveTCGCustomCollectionLayoutCard,
  normalizeTCGCustomCollectionCards,
  normalizeTCGCustomCollectionLayouts,
  normalizeTCGCustomCollections,
  removeTCGCustomCollectionCard,
  swapTCGCustomCollectionLayoutCards,
  TCG_CUSTOM_COLLECTION_CARD_NAME_MAX_LENGTH,
  TCG_CUSTOM_COLLECTION_DESCRIPTION_MAX_LENGTH,
  TCG_CUSTOM_COLLECTION_NAME_MAX_LENGTH,
  type TCGCustomCollection,
  type TCGCustomCollectionCard,
  type TCGCustomCollectionGridPreset,
  type TCGCustomCollectionLayout,
  type TCGCustomCollectionLayoutCardRef,
} from '@primedex/core/lib/tcg-custom-collections';
import {
  isTCGCardLanguage,
  normalizeTCGCardLanguage,
  type TCGCardLanguage,
} from '@primedex/core/lib/tcg-language';
import { getTCGCardCached } from '@/lib/api/server-cache';
import type { PostgresSql } from '@/lib/database/postgres';
import { sha256 } from '@/lib/public-api';
import { getCardSnapshot, listCardHoldings, PublicCardError, type CardSnapshot } from '@/lib/public-api-tcg';
import { advanceTcgApiSyncMetadata, attachTcgApiSyncMetadata, type TcgApiState } from '@/lib/tcg-api-sync';
import { normalizeTcgCardId, normalizeUserStateData } from '@/lib/tcg-owned-cards';

const MODEL_VERSION = 3;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_BINDER_CARD_QUANTITY = 9_999;
const MAX_BATCH_CARDS = 100;
const MAX_QUERY_LENGTH = 120;
const CARD_FETCH_CONCURRENCY = 5;

export type BinderDuplicatePolicy = 'increment' | 'set' | 'skip';

export interface BinderSummary {
  id: string;
  name: string;
  description: string | null;
  cardCount: number;
  physicalCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface BinderCardHolding {
  setId: string | null;
  variant: TCGCollectionVariant;
  quantity: number;
}

export interface BinderCardEntry {
  cardId: string;
  language: TCGCardLanguage;
  cardName: string;
  quantity: number;
  addedAt: string;
  holdings: BinderCardHolding[];
}

export interface BinderAddResultItem {
  cardId: string;
  language: TCGCardLanguage;
  status: 'added' | 'incremented' | 'set' | 'skipped';
  quantity: number;
}

interface UserStateRow {
  data: unknown;
  updated_at: string;
}

type CachedCard = NonNullable<Awaited<ReturnType<typeof getTCGCardCached>>>;

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function searchText(value: string): string {
  return value.normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase();
}

function normalizeQuery(query: unknown): string {
  if (query === undefined || query === null) return '';
  if (typeof query !== 'string') {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'q must be a string.');
  }
  const trimmed = query.trim();
  if (trimmed.length > MAX_QUERY_LENGTH) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', `q must be at most ${MAX_QUERY_LENGTH} characters.`);
  }
  return searchText(trimmed);
}

function parseLanguage(value: unknown): TCGCardLanguage {
  if (typeof value !== 'string') {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'language is required.');
  }
  const normalized = normalizeTCGCardLanguage(value);
  if (!normalized || !isTCGCardLanguage(normalized)) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'The TCG language is invalid.');
  }
  return normalized;
}

function parseVariant(value: unknown): TCGCollectionVariant {
  const variant = value === undefined ? 'unspecified' : value;
  if (variant !== 'unspecified' && !(TCG_PHYSICAL_VARIANTS as readonly unknown[]).includes(variant)) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'The card variant is invalid.');
  }
  return variant as TCGCollectionVariant;
}

function parseQuantity(value: unknown, min = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > MAX_BINDER_CARD_QUANTITY) {
    throw new PublicCardError(
      422,
      'VALIDATION_ERROR',
      `quantity must be an integer between ${min} and ${MAX_BINDER_CARD_QUANTITY}.`,
    );
  }
  return value;
}

function parseCardId(value: unknown): string {
  const normalized = normalizeTcgCardId(value);
  if (!normalized) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'The TCG card id is invalid.');
  }
  return normalized;
}

function readNormalizedBinders(state: TcgApiState): {
  collections: TCGCustomCollection[];
  cards: TCGCustomCollectionCard[];
} {
  const collections = normalizeTCGCustomCollections(state.tcgCustomCollections ?? []) ?? [];
  const cards = normalizeTCGCustomCollectionCards(
    state.tcgCustomCollectionCards ?? [],
    collections.map((collection) => collection.id),
  ) ?? [];
  return { collections, cards };
}

function toBinderSummary(
  collection: TCGCustomCollection,
  cards: readonly TCGCustomCollectionCard[],
): BinderSummary {
  let cardCount = 0;
  let physicalCount = 0;
  for (const card of cards) {
    if (card.collectionId !== collection.id) continue;
    cardCount += 1;
    const qty = card.quantity ?? 1;
    if (qty > 0) physicalCount += qty;
  }
  return {
    id: collection.id,
    name: collection.name,
    description: collection.description ?? null,
    cardCount,
    physicalCount,
    createdAt: collection.createdAt,
    updatedAt: collection.updatedAt,
  };
}

function toBinderCardEntry(
  card: TCGCustomCollectionCard,
  holdingsByCardAndLang: Map<string, BinderCardHolding[]>,
): BinderCardEntry {
  const key = `${card.language}\u001f${card.cardId.toLowerCase()}`;
  return {
    cardId: card.cardId,
    language: card.language,
    cardName: card.cardName,
    quantity: card.quantity ?? 1,
    addedAt: card.addedAt,
    holdings: holdingsByCardAndLang.get(key) ?? [],
  };
}

function buildHoldingsMap(state: TcgApiState): Map<string, BinderCardHolding[]> {
  const map = new Map<string, BinderCardHolding[]>();
  for (const holding of listCardHoldings(state)) {
    if (!holding.language) continue;
    const key = `${holding.language}\u001f${holding.cardId.toLowerCase()}`;
    const list = map.get(key) ?? [];
    list.push({
      setId: holding.setId,
      variant: holding.variant,
      quantity: holding.quantity,
    });
    map.set(key, list);
  }
  return map;
}

function normalizeLayoutsIfPresent(
  previousLayouts: unknown,
  collections: readonly TCGCustomCollection[],
  cards: readonly TCGCustomCollectionCard[],
): TCGCustomCollectionLayout[] | undefined {
  if (!Array.isArray(previousLayouts)) return undefined;
  const normalized = normalizeTCGCustomCollectionLayouts(
    previousLayouts,
    collections.map((collection) => collection.id),
    cards,
  );
  if (!normalized) {
    throw new PublicCardError(422, 'INVALID_COLLECTION', 'The updated binder layout is invalid.');
  }
  if (!isTCGCustomCollectionLayoutWithinSyncBudget(normalized)) {
    throw new PublicCardError(422, 'COLLECTION_LIMIT_REACHED', 'The binder layout exceeds the sync budget.');
  }
  return normalized;
}

function truncateCardName(name: string): string {
  const trimmed = name.normalize('NFKC').trim();
  return trimmed.length > TCG_CUSTOM_COLLECTION_CARD_NAME_MAX_LENGTH
    ? trimmed.slice(0, TCG_CUSTOM_COLLECTION_CARD_NAME_MAX_LENGTH).trim()
    : trimmed;
}

async function fetchCardsBounded(
  pairs: Array<{ cardId: string; language: TCGCardLanguage }>,
): Promise<Map<string, CachedCard>> {
  const unique = new Map<string, { cardId: string; language: TCGCardLanguage }>();
  for (const pair of pairs) {
    const key = `${pair.language}\u001f${pair.cardId}`;
    if (!unique.has(key)) unique.set(key, pair);
  }
  const entries = [...unique.entries()];
  const results = new Map<string, CachedCard>();
  let cursor = 0;

  async function worker() {
    while (cursor < entries.length) {
      const index = cursor;
      cursor += 1;
      const [key, { cardId, language }] = entries[index];
      const card = await getTCGCardCached(cardId, language);
      if (!card) {
        throw new PublicCardError(502, 'CARD_DATA_UNAVAILABLE', `Card data could not be verified for ${cardId} (${language}).`);
      }
      if (!card.set?.id) {
        throw new PublicCardError(422, 'INVALID_CARD', `The card ${cardId} does not belong to a valid set.`);
      }
      if (!encodeTCGCollectionKey(language, card.set.id)) {
        throw new PublicCardError(422, 'INVALID_CARD', `The card ${cardId} has an invalid set id.`);
      }
      results.set(key, card);
    }
  }

  const workerCount = Math.min(CARD_FETCH_CONCURRENCY, entries.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

function sumBinderCardQuantity(
  cards: readonly TCGCustomCollectionCard[],
  cardId: string,
  language: TCGCardLanguage,
): number {
  let total = 0;
  for (const card of cards) {
    if (card.cardId === cardId && card.language === language) {
      const qty = card.quantity ?? 1;
      if (qty > 0) total += qty;
    }
  }
  return total;
}

function sumGlobalCardQuantity(
  collectionCards: readonly string[],
  legacyCards: readonly string[],
  cardId: string,
  language: TCGCardLanguage,
): number {
  let total = 0;
  for (const token of collectionCards) {
    const decoded = decodeTCGCollectionCardKey(token);
    if (decoded && decoded.cardId === cardId && decoded.language === language) {
      total += decoded.quantity;
    }
  }
  const hasStructured = total > 0;
  if (!hasStructured && legacyCards.some((entry) => entry.trim().toLowerCase() === cardId)) {
    return 1;
  }
  return total;
}

function syncGlobalDeficit(
  state: {
    collectionCards: string[];
    legacyCards: string[];
    collections: string[];
    activeCollections: string[];
  },
  cardId: string,
  language: TCGCardLanguage,
  setId: string,
  allocations: Array<{ variant: TCGCollectionVariant; amount: number }>,
): void {
  const collectionKey = encodeTCGCollectionKey(language, setId);
  if (!collectionKey) {
    throw new PublicCardError(422, 'INVALID_CARD', 'The card set id is invalid.');
  }
  for (const { variant, amount } of allocations) {
    if (amount <= 0) continue;
    const currentQty = getTCGCollectionCardQuantity(collectionKey, cardId, variant, state.collectionCards);
    const nextQty = currentQty + amount;
    if (nextQty > MAX_BINDER_CARD_QUANTITY) {
      throw new PublicCardError(422, 'COLLECTION_LIMIT_REACHED', 'The card quantity exceeds the collection limit.');
    }
    state.collectionCards = setTCGCollectionVariantQuantity(
      collectionKey,
      cardId,
      variant,
      nextQty,
      state.collectionCards,
    );
    if (getTCGCollectionCardQuantity(collectionKey, cardId, variant, state.collectionCards) !== nextQty) {
      throw new PublicCardError(422, 'COLLECTION_LIMIT_REACHED', 'The card quantity exceeds the collection limit.');
    }
  }
  state.legacyCards = state.legacyCards.filter((entry) => entry.trim().toLowerCase() !== cardId);
  if (!state.collections.includes(collectionKey)) {
    state.collections = [...state.collections, collectionKey];
  }
  if (!state.activeCollections.includes(collectionKey)) {
    state.activeCollections = [...state.activeCollections, collectionKey];
  }
  if (countPhysicalTCGCards(state.collectionCards, state.legacyCards) > MAX_TCG_COLLECTION_PHYSICAL_CARDS) {
    throw new PublicCardError(
      422,
      'COLLECTION_LIMIT_REACHED',
      `The collection is at its ${MAX_TCG_COLLECTION_PHYSICAL_CARDS}-card limit.`,
    );
  }
}

async function persistBinderState<T>(
  sql: PostgresSql,
  userId: string,
  keyId: string,
  mutate: (snapshot: CardSnapshot) => Promise<{
    nextState: TcgApiState;
    result: T;
    unchanged?: boolean;
  }> | {
    nextState: TcgApiState;
    result: T;
    unchanged?: boolean;
  },
): Promise<T & { updatedAt: string }> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = await getCardSnapshot(sql, userId);
    const { nextState, result, unchanged } = await mutate(current);
    if (unchanged) {
      return {
        ...result,
        updatedAt: current.updatedAt ?? new Date().toISOString(),
      };
    }

    const normalized = normalizeUserStateData({
      ...nextState,
      tcgCollectionModelVersion: MODEL_VERSION,
    });
    if (!normalized) {
      throw new PublicCardError(422, 'INVALID_COLLECTION', 'The updated binder collection is invalid.');
    }

    const metadata = advanceTcgApiSyncMetadata(
      current.metadata,
      current.state,
      normalized,
      `api:${keyId}`,
    );
    const nextData = attachTcgApiSyncMetadata(normalized, metadata);
    const serialized = JSON.stringify(nextData);

    let updatedRows: UserStateRow[];
    if (current.updatedAt === null) {
      updatedRows = await sql`
        insert into public.user_state (user_id, data)
        values (${userId}::uuid, ${serialized}::jsonb)
        on conflict (user_id) do nothing
        returning data, updated_at::text as updated_at
      ` as UserStateRow[];
    } else {
      updatedRows = await sql`
        update public.user_state
        set data = ${serialized}::jsonb
        where user_id = ${userId}::uuid
          and updated_at = ${current.updatedAt}::timestamptz
        returning data, updated_at::text as updated_at
      ` as UserStateRow[];
    }

    if (updatedRows[0]) {
      return {
        ...result,
        updatedAt: updatedRows[0].updated_at,
      };
    }
  }
  throw new PublicCardError(409, 'STATE_CONFLICT', 'The collection changed concurrently. Retry the request.');
}

export function listBinders(
  state: TcgApiState,
  options: { query?: string } = {},
): BinderSummary[] {
  const normalizedQuery = normalizeQuery(options.query);
  const { collections, cards } = readNormalizedBinders(state);
  const summaries = collections.map((collection) => toBinderSummary(collection, cards));

  if (!normalizedQuery) return summaries;

  const ranked = summaries
    .map((summary, canonicalIndex) => {
      const name = searchText(summary.name);
      const description = summary.description ? searchText(summary.description) : '';
      let rank = -1;
      if (name === normalizedQuery) rank = 0;
      else if (name.startsWith(normalizedQuery)) rank = 1;
      else if (name.includes(normalizedQuery)) rank = 2;
      else if (description.includes(normalizedQuery)) rank = 3;
      return { summary, rank, canonicalIndex };
    })
    .filter((entry) => entry.rank >= 0)
    .sort((left, right) => left.rank - right.rank || left.canonicalIndex - right.canonicalIndex);

  return ranked.map((entry) => entry.summary);
}

export function getBinderDetail(
  state: TcgApiState,
  binderId: string,
  options: { language?: string; query?: string } = {},
): { binder: BinderSummary; cards: BinderCardEntry[] } {
  if (!isUuid(binderId)) {
    throw new PublicCardError(404, 'NOT_FOUND', 'Binder not found.');
  }
  const normalizedBinderId = binderId.toLowerCase();
  const languageFilter = options.language !== undefined ? parseLanguage(options.language) : undefined;
  const normalizedQuery = normalizeQuery(options.query);

  const { collections, cards } = readNormalizedBinders(state);
  const binder = collections.find((collection) => collection.id === normalizedBinderId);
  if (!binder) {
    throw new PublicCardError(404, 'NOT_FOUND', 'Binder not found.');
  }

  const holdingsMap = buildHoldingsMap(state);
  const filteredCards = cards
    .filter((card) => {
      if (card.collectionId !== normalizedBinderId) return false;
      if (languageFilter && card.language !== languageFilter) return false;
      if (normalizedQuery) {
        return searchText(`${card.cardName} ${card.cardId} ${card.language}`).includes(normalizedQuery);
      }
      return true;
    })
    .map((card) => toBinderCardEntry(card, holdingsMap));

  return {
    binder: toBinderSummary(binder, cards),
    cards: filteredCards,
  };
}

export async function createBinder(
  sql: PostgresSql,
  userId: string,
  keyId: string,
  input: { name: unknown; description?: unknown },
): Promise<{ binder: BinderSummary; updatedAt: string }> {
  if (typeof input.name !== 'string') {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'name is required.');
  }
  const trimmedName = input.name.normalize('NFKC').trim();
  if (!trimmedName || trimmedName.length > TCG_CUSTOM_COLLECTION_NAME_MAX_LENGTH) {
    throw new PublicCardError(
      422,
      'VALIDATION_ERROR',
      `name must be between 1 and ${TCG_CUSTOM_COLLECTION_NAME_MAX_LENGTH} characters.`,
    );
  }
  if (input.description !== undefined && input.description !== null && typeof input.description !== 'string') {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'description must be a string.');
  }
  const rawDescription = typeof input.description === 'string' ? input.description : '';
  if (rawDescription.normalize('NFKC').trim().length > TCG_CUSTOM_COLLECTION_DESCRIPTION_MAX_LENGTH) {
    throw new PublicCardError(
      422,
      'VALIDATION_ERROR',
      `description must be at most ${TCG_CUSTOM_COLLECTION_DESCRIPTION_MAX_LENGTH} characters.`,
    );
  }

  const binderId = randomUUID().toLowerCase();
  const now = new Date().toISOString();
  const created = createTCGCustomCollection(binderId, trimmedName, rawDescription, now);
  if (!created) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'Invalid binder parameters.');
  }

  return persistBinderState(sql, userId, keyId, (current) => {
    const { collections, cards } = readNormalizedBinders(current.state);
    const nextCollections = [...collections, created];
    return {
      nextState: {
        ...current.state,
        tcgCustomCollections: nextCollections,
        tcgCustomCollectionCards: cards,
      },
      result: { binder: toBinderSummary(created, cards) },
    };
  });
}

export async function updateBinder(
  sql: PostgresSql,
  userId: string,
  keyId: string,
  binderId: string,
  input: { name?: unknown; description?: unknown },
): Promise<{ binder: BinderSummary; updatedAt: string }> {
  if (!isUuid(binderId)) {
    throw new PublicCardError(404, 'NOT_FOUND', 'Binder not found.');
  }
  const normalizedBinderId = binderId.toLowerCase();

  const hasName = input.name !== undefined;
  const hasDescription = input.description !== undefined;
  if (!hasName && !hasDescription) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'At least one of name or description is required.');
  }

  let nextNameInput: string | undefined;
  if (hasName) {
    if (typeof input.name !== 'string') {
      throw new PublicCardError(422, 'VALIDATION_ERROR', 'name must be a string.');
    }
    const trimmed = input.name.normalize('NFKC').trim();
    if (!trimmed || trimmed.length > TCG_CUSTOM_COLLECTION_NAME_MAX_LENGTH) {
      throw new PublicCardError(
        422,
        'VALIDATION_ERROR',
        `name must be between 1 and ${TCG_CUSTOM_COLLECTION_NAME_MAX_LENGTH} characters.`,
      );
    }
    nextNameInput = trimmed;
  }

  let nextDescriptionInput: string | undefined;
  if (hasDescription) {
    if (input.description !== null && typeof input.description !== 'string') {
      throw new PublicCardError(422, 'VALIDATION_ERROR', 'description must be a string or null.');
    }
    const rawDesc = typeof input.description === 'string' ? input.description : '';
    if (rawDesc.normalize('NFKC').trim().length > TCG_CUSTOM_COLLECTION_DESCRIPTION_MAX_LENGTH) {
      throw new PublicCardError(
        422,
        'VALIDATION_ERROR',
        `description must be at most ${TCG_CUSTOM_COLLECTION_DESCRIPTION_MAX_LENGTH} characters.`,
      );
    }
    nextDescriptionInput = rawDesc;
  }

  return persistBinderState(sql, userId, keyId, (current) => {
    const { collections, cards } = readNormalizedBinders(current.state);
    const existing = collections.find((collection) => collection.id === normalizedBinderId);
    if (!existing) {
      throw new PublicCardError(404, 'NOT_FOUND', 'Binder not found.');
    }

    const now = new Date().toISOString();
    const nextCollections = editTCGCustomCollection(
      normalizedBinderId,
      {
        name: nextNameInput ?? existing.name,
        description: nextDescriptionInput !== undefined ? nextDescriptionInput : existing.description,
      },
      now,
      collections,
    );
    if (!nextCollections) {
      throw new PublicCardError(422, 'VALIDATION_ERROR', 'Invalid binder parameters.');
    }
    const updated = nextCollections.find((collection) => collection.id === normalizedBinderId)!;
    return {
      nextState: {
        ...current.state,
        tcgCustomCollections: nextCollections,
        tcgCustomCollectionCards: cards,
      },
      result: { binder: toBinderSummary(updated, cards) },
    };
  });
}

export async function addCardsToBinder(
  sql: PostgresSql,
  userId: string,
  keyId: string,
  binderId: string,
  input: { cards: unknown; onDuplicate?: unknown; syncCollection?: unknown },
): Promise<{ binder: BinderSummary; results: BinderAddResultItem[]; updatedAt: string }> {
  if (!isUuid(binderId)) {
    throw new PublicCardError(404, 'NOT_FOUND', 'Binder not found.');
  }
  const normalizedBinderId = binderId.toLowerCase();

  if (!Array.isArray(input.cards) || input.cards.length < 1 || input.cards.length > MAX_BATCH_CARDS) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', `cards must be an array of 1 to ${MAX_BATCH_CARDS} items.`);
  }

  const onDuplicate = input.onDuplicate === undefined ? 'increment' : input.onDuplicate;
  if (onDuplicate !== 'increment' && onDuplicate !== 'set' && onDuplicate !== 'skip') {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'onDuplicate must be increment, set, or skip.');
  }

  const syncCollection = input.syncCollection === undefined ? true : input.syncCollection;
  if (typeof syncCollection !== 'boolean') {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'syncCollection must be a boolean.');
  }

  const parsedItems = input.cards.map((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new PublicCardError(422, 'VALIDATION_ERROR', 'Each card entry must be an object.');
    }
    const item = raw as Record<string, unknown>;
    const cardId = parseCardId(item.cardId);
    const language = parseLanguage(item.language);
    const variant = parseVariant(item.variant);
    const quantity = item.quantity === undefined ? 1 : parseQuantity(item.quantity, 0);
    return { cardId, language, variant, quantity };
  });

  const resolvedCards = await fetchCardsBounded(parsedItems);

  for (const item of parsedItems) {
    const key = `${item.language}\u001f${item.cardId}`;
    const card = resolvedCards.get(key)!;
    if (item.variant !== 'unspecified' && card.variants?.[item.variant as keyof NonNullable<typeof card.variants>] !== true) {
      throw new PublicCardError(422, 'VARIANT_UNAVAILABLE', `Variant ${item.variant} is not available for ${item.cardId}.`);
    }
  }

  // Deduplicate intra-batch on (cardId, language) while retaining per-variant quantities for global sync
  interface AggregatedBatchEntry {
    cardId: string;
    language: TCGCardLanguage;
    cardName: string;
    setId: string;
    totalQuantity: number;
    lastQuantity: number;
    variants: Array<{ variant: TCGCollectionVariant; quantity: number }>;
  }

  const aggregated = new Map<string, AggregatedBatchEntry>();
  for (const item of parsedItems) {
    const key = `${item.language}\u001f${item.cardId}`;
    const cached = resolvedCards.get(key)!;
    const existing = aggregated.get(key);
    if (existing) {
      existing.totalQuantity += item.quantity;
      existing.lastQuantity = item.quantity;
      existing.variants.push({ variant: item.variant, quantity: item.quantity });
    } else {
      aggregated.set(key, {
        cardId: item.cardId,
        language: item.language,
        cardName: truncateCardName(cached.name),
        setId: cached.set!.id,
        totalQuantity: item.quantity,
        lastQuantity: item.quantity,
        variants: [{ variant: item.variant, quantity: item.quantity }],
      });
    }
  }

  return persistBinderState(sql, userId, keyId, (current) => {
    const { collections, cards } = readNormalizedBinders(current.state);
    const binder = collections.find((collection) => collection.id === normalizedBinderId);
    if (!binder) {
      throw new PublicCardError(404, 'NOT_FOUND', 'Binder not found.');
    }

    let nextBinderCards = [...cards];
    const now = new Date().toISOString();
    const results: BinderAddResultItem[] = [];
    const syncedTargets: AggregatedBatchEntry[] = [];

    for (const entry of aggregated.values()) {
      const identity = getTCGCustomCollectionCardIdentity(normalizedBinderId, entry.cardId, entry.language);
      const existingIndex = nextBinderCards.findIndex(
        (card) => getTCGCustomCollectionCardIdentity(card.collectionId, card.cardId, card.language) === identity,
      );

      if (existingIndex < 0) {
        if (entry.totalQuantity > MAX_BINDER_CARD_QUANTITY) {
          throw new PublicCardError(422, 'VALIDATION_ERROR', `Resulting quantity for ${entry.cardId} exceeds ${MAX_BINDER_CARD_QUANTITY}.`);
        }
        nextBinderCards = addTCGCustomCollectionCard(collections, nextBinderCards, {
          collectionId: normalizedBinderId,
          cardId: entry.cardId,
          language: entry.language,
          cardName: entry.cardName,
          addedAt: now,
          quantity: entry.totalQuantity,
        });
        results.push({
          cardId: entry.cardId,
          language: entry.language,
          status: 'added',
          quantity: entry.totalQuantity,
        });
        if (entry.totalQuantity > 0) syncedTargets.push(entry);
      } else {
        const existingCard = nextBinderCards[existingIndex];
        const currentQty = existingCard.quantity ?? 1;
        if (onDuplicate === 'skip') {
          results.push({
            cardId: entry.cardId,
            language: entry.language,
            status: 'skipped',
            quantity: currentQty,
          });
          continue;
        }
        const newQty = onDuplicate === 'increment'
          ? currentQty + entry.totalQuantity
          : entry.lastQuantity;
        if (newQty > MAX_BINDER_CARD_QUANTITY) {
          throw new PublicCardError(422, 'VALIDATION_ERROR', `Resulting quantity for ${entry.cardId} exceeds ${MAX_BINDER_CARD_QUANTITY}.`);
        }
        nextBinderCards[existingIndex] = {
          ...existingCard,
          cardName: entry.cardName,
          quantity: newQty,
        };
        results.push({
          cardId: entry.cardId,
          language: entry.language,
          status: onDuplicate === 'increment' ? 'incremented' : 'set',
          quantity: newQty,
        });
        if (newQty > currentQty && newQty > 0) syncedTargets.push(entry);
      }
    }

    const nextLayouts = normalizeLayoutsIfPresent(
      current.state.tcgCustomCollectionLayouts,
      collections,
      nextBinderCards,
    );

    const globalState = {
      collectionCards: normalizeTCGCollectionCardKeys(current.state.tcgCollectionCards) ?? [],
      legacyCards: Array.isArray(current.state.tcgLegacyOwnedCards)
        ? current.state.tcgLegacyOwnedCards.filter((item): item is string => typeof item === 'string')
        : [],
      collections: normalizeTCGCollectionKeys(current.state.tcgCollections) ?? [],
      activeCollections: normalizeTCGCollectionKeys(current.state.tcgActiveCollections) ?? [],
    };

    if (syncCollection) {
      for (const entry of syncedTargets) {
        const totalBinderQty = sumBinderCardQuantity(nextBinderCards, entry.cardId, entry.language);
        const totalGlobalQty = sumGlobalCardQuantity(
          globalState.collectionCards,
          globalState.legacyCards,
          entry.cardId,
          entry.language,
        );
        let deficit = totalBinderQty - totalGlobalQty;
        if (deficit <= 0) continue;

        const positiveVariants = entry.variants.filter((v) => v.quantity > 0);
        const collectionKey = encodeTCGCollectionKey(entry.language, entry.setId);
        const allocations = new Map<TCGCollectionVariant, number>();
        if (collectionKey) {
          // First cover variants that are not yet owned globally at the requested quantity.
          for (const item of positiveVariants) {
            if (deficit <= 0) break;
            const existingGlobal = getTCGCollectionCardQuantity(
              collectionKey,
              entry.cardId,
              item.variant,
              globalState.collectionCards,
            );
            const alreadyAllocated = allocations.get(item.variant) ?? 0;
            const needed = Math.max(0, item.quantity - (existingGlobal + alreadyAllocated));
            if (needed > 0) {
              const take = Math.min(deficit, needed);
              allocations.set(item.variant, alreadyAllocated + take);
              deficit -= take;
            }
          }
        }
        if (deficit > 0) {
          const fallbackVariant = positiveVariants[positiveVariants.length - 1]?.variant ?? 'unspecified';
          allocations.set(fallbackVariant, (allocations.get(fallbackVariant) ?? 0) + deficit);
        }
        syncGlobalDeficit(
          globalState,
          entry.cardId,
          entry.language,
          entry.setId,
          [...allocations.entries()].map(([variant, amount]) => ({ variant, amount })),
        );
      }
    }

    const nextState: TcgApiState = {
      ...current.state,
      tcgCustomCollections: collections,
      tcgCustomCollectionCards: nextBinderCards,
      ...(nextLayouts ? { tcgCustomCollectionLayouts: nextLayouts } : {}),
      tcgCollectionCards: globalState.collectionCards,
      tcgLegacyOwnedCards: globalState.legacyCards,
      tcgCollections: globalState.collections,
      tcgActiveCollections: globalState.activeCollections,
      tcgOwnedCards: deriveTCGOwnedCardIds(globalState.collectionCards, globalState.legacyCards),
    };

    return {
      nextState,
      result: {
        binder: toBinderSummary(binder, nextBinderCards),
        results,
      },
    };
  });
}

export async function setBinderCardQuantity(
  sql: PostgresSql,
  userId: string,
  keyId: string,
  binderId: string,
  rawCardId: string,
  input: { language: unknown; quantity: unknown; variant?: unknown; syncCollection?: unknown },
): Promise<{ card: BinderCardEntry; binder: BinderSummary; updatedAt: string }> {
  if (!isUuid(binderId)) {
    throw new PublicCardError(404, 'NOT_FOUND', 'Binder not found.');
  }
  const normalizedBinderId = binderId.toLowerCase();
  const cardId = parseCardId(rawCardId);
  const language = parseLanguage(input.language);
  const quantity = parseQuantity(input.quantity, 0);
  const variant = parseVariant(input.variant);
  const syncCollection = input.syncCollection === undefined ? true : input.syncCollection;
  if (typeof syncCollection !== 'boolean') {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'syncCollection must be a boolean.');
  }

  let cachedCard: CachedCard | null = null;

  return persistBinderState(sql, userId, keyId, async (current) => {
    const { collections, cards } = readNormalizedBinders(current.state);
    const binder = collections.find((collection) => collection.id === normalizedBinderId);
    if (!binder) {
      throw new PublicCardError(404, 'NOT_FOUND', 'Binder not found.');
    }

    const identity = getTCGCustomCollectionCardIdentity(normalizedBinderId, cardId, language);
    const cardIndex = cards.findIndex(
      (entry) => getTCGCustomCollectionCardIdentity(entry.collectionId, entry.cardId, entry.language) === identity,
    );
    if (cardIndex < 0) {
      throw new PublicCardError(404, 'NOT_FOUND', 'Card not found in this binder.');
    }

    const nextBinderCards = cards.map((entry, idx) => (
      idx === cardIndex ? { ...entry, quantity } : entry
    ));
    const nextLayouts = normalizeLayoutsIfPresent(
      current.state.tcgCustomCollectionLayouts,
      collections,
      nextBinderCards,
    );

    const globalState = {
      collectionCards: normalizeTCGCollectionCardKeys(current.state.tcgCollectionCards) ?? [],
      legacyCards: Array.isArray(current.state.tcgLegacyOwnedCards)
        ? current.state.tcgLegacyOwnedCards.filter((item): item is string => typeof item === 'string')
        : [],
      collections: normalizeTCGCollectionKeys(current.state.tcgCollections) ?? [],
      activeCollections: normalizeTCGCollectionKeys(current.state.tcgActiveCollections) ?? [],
    };

    if (syncCollection && quantity > 0) {
      const totalBinderQty = sumBinderCardQuantity(nextBinderCards, cardId, language);
      const totalGlobalQty = sumGlobalCardQuantity(
        globalState.collectionCards,
        globalState.legacyCards,
        cardId,
        language,
      );
      const deficit = totalBinderQty - totalGlobalQty;
      if (deficit > 0) {
        if (!cachedCard) {
          const fetched = await fetchCardsBounded([{ cardId, language }]);
          cachedCard = fetched.get(`${language}\u001f${cardId}`)!;
        }
        if (variant !== 'unspecified' && cachedCard.variants?.[variant as keyof NonNullable<typeof cachedCard.variants>] !== true) {
          throw new PublicCardError(422, 'VARIANT_UNAVAILABLE', `Variant ${variant} is not available for ${cardId}.`);
        }
        syncGlobalDeficit(globalState, cardId, language, cachedCard.set!.id, [{ variant, amount: deficit }]);
      }
    }

    const nextState: TcgApiState = {
      ...current.state,
      tcgCustomCollections: collections,
      tcgCustomCollectionCards: nextBinderCards,
      ...(nextLayouts ? { tcgCustomCollectionLayouts: nextLayouts } : {}),
      tcgCollectionCards: globalState.collectionCards,
      tcgLegacyOwnedCards: globalState.legacyCards,
      tcgCollections: globalState.collections,
      tcgActiveCollections: globalState.activeCollections,
      tcgOwnedCards: deriveTCGOwnedCardIds(globalState.collectionCards, globalState.legacyCards),
    };

    const holdingsMap = buildHoldingsMap(nextState);
    return {
      nextState,
      result: {
        card: toBinderCardEntry(nextBinderCards[cardIndex], holdingsMap),
        binder: toBinderSummary(binder, nextBinderCards),
      },
    };
  });
}

export async function removeCardsFromBinder(
  sql: PostgresSql,
  userId: string,
  keyId: string,
  binderId: string,
  input: { cards: unknown },
): Promise<{
  binder: BinderSummary;
  removed: Array<{ cardId: string; language: TCGCardLanguage }>;
  notFound: Array<{ cardId: string; language: TCGCardLanguage }>;
  updatedAt: string;
}> {
  if (!isUuid(binderId)) {
    throw new PublicCardError(404, 'NOT_FOUND', 'Binder not found.');
  }
  const normalizedBinderId = binderId.toLowerCase();

  if (!Array.isArray(input.cards) || input.cards.length < 1 || input.cards.length > MAX_BATCH_CARDS) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', `cards must be an array of 1 to ${MAX_BATCH_CARDS} items.`);
  }

  const seen = new Set<string>();
  const targets: Array<{ cardId: string; language: TCGCardLanguage }> = [];
  for (const raw of input.cards) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new PublicCardError(422, 'VALIDATION_ERROR', 'Each card entry must be an object.');
    }
    const item = raw as Record<string, unknown>;
    const cardId = parseCardId(item.cardId);
    const language = parseLanguage(item.language);
    const key = `${language}\u001f${cardId}`;
    if (!seen.has(key)) {
      seen.add(key);
      targets.push({ cardId, language });
    }
  }

  return persistBinderState(sql, userId, keyId, (current) => {
    const { collections, cards } = readNormalizedBinders(current.state);
    const binder = collections.find((collection) => collection.id === normalizedBinderId);
    if (!binder) {
      throw new PublicCardError(404, 'NOT_FOUND', 'Binder not found.');
    }

    let nextBinderCards = [...cards];
    const removed: Array<{ cardId: string; language: TCGCardLanguage }> = [];
    const notFound: Array<{ cardId: string; language: TCGCardLanguage }> = [];

    for (const target of targets) {
      const beforeLength = nextBinderCards.length;
      nextBinderCards = removeTCGCustomCollectionCard(
        normalizedBinderId,
        target.cardId,
        target.language,
        nextBinderCards,
      );
      if (nextBinderCards.length < beforeLength) {
        removed.push(target);
      } else {
        notFound.push(target);
      }
    }

    const nextLayouts = normalizeLayoutsIfPresent(
      current.state.tcgCustomCollectionLayouts,
      collections,
      nextBinderCards,
    );

    return {
      nextState: {
        ...current.state,
        tcgCustomCollections: collections,
        tcgCustomCollectionCards: nextBinderCards,
        ...(nextLayouts ? { tcgCustomCollectionLayouts: nextLayouts } : {}),
      },
      result: {
        binder: toBinderSummary(binder, nextBinderCards),
        removed,
        notFound,
      },
    };
  });
}

export async function moveCardsBetweenBinders(
  sql: PostgresSql,
  userId: string,
  keyId: string,
  sourceBinderId: string,
  input: { targetBinderId: unknown; cards: unknown },
): Promise<{
  sourceBinder: BinderSummary;
  targetBinder: BinderSummary;
  moved: Array<{ cardId: string; language: TCGCardLanguage; quantity: number }>;
  updatedAt: string;
}> {
  if (!isUuid(sourceBinderId)) {
    throw new PublicCardError(404, 'NOT_FOUND', 'Source binder not found.');
  }
  const normalizedSourceId = sourceBinderId.toLowerCase();

  if (!isUuid(input.targetBinderId)) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'targetBinderId must be a valid UUID.');
  }
  const normalizedTargetId = input.targetBinderId.toLowerCase();
  if (normalizedSourceId === normalizedTargetId) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'Source and target binders must be different.');
  }

  if (!Array.isArray(input.cards) || input.cards.length < 1 || input.cards.length > MAX_BATCH_CARDS) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', `cards must be an array of 1 to ${MAX_BATCH_CARDS} items.`);
  }

  const seen = new Set<string>();
  const items = input.cards.map((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new PublicCardError(422, 'VALIDATION_ERROR', 'Each card entry must be an object.');
    }
    const item = raw as Record<string, unknown>;
    const cardId = parseCardId(item.cardId);
    const language = parseLanguage(item.language);
    const quantity = item.quantity === undefined ? undefined : parseQuantity(item.quantity, 1);
    const key = `${language}\u001f${cardId}`;
    if (seen.has(key)) {
      throw new PublicCardError(422, 'VALIDATION_ERROR', `Duplicate card ${cardId} (${language}) in move request.`);
    }
    seen.add(key);
    return { cardId, language, quantity };
  });

  return persistBinderState(sql, userId, keyId, (current) => {
    const { collections, cards } = readNormalizedBinders(current.state);
    const sourceBinder = collections.find((collection) => collection.id === normalizedSourceId);
    if (!sourceBinder) {
      throw new PublicCardError(404, 'NOT_FOUND', 'Source binder not found.');
    }
    const targetBinder = collections.find((collection) => collection.id === normalizedTargetId);
    if (!targetBinder) {
      throw new PublicCardError(404, 'NOT_FOUND', 'Target binder not found.');
    }

    // Validate all moves atomically before mutating anything
    const plan: Array<{
      cardId: string;
      language: TCGCardLanguage;
      sourceCard: TCGCustomCollectionCard;
      sourceQty: number;
      moveQty: number;
      targetQty: number;
    }> = [];

    for (const item of items) {
      const sourceIdentity = getTCGCustomCollectionCardIdentity(normalizedSourceId, item.cardId, item.language);
      const sourceCard = cards.find(
        (entry) => getTCGCustomCollectionCardIdentity(entry.collectionId, entry.cardId, entry.language) === sourceIdentity,
      );
      if (!sourceCard) {
        throw new PublicCardError(404, 'NOT_FOUND', `Card ${item.cardId} (${item.language}) not found in source binder.`);
      }
      const sourceQty = sourceCard.quantity ?? 1;
      const moveQty = item.quantity ?? sourceQty;
      if (item.quantity !== undefined && (moveQty < 1 || moveQty > sourceQty)) {
        throw new PublicCardError(
          422,
          'VALIDATION_ERROR',
          `Cannot move ${moveQty} copies of ${item.cardId} (${item.language}); source binder has ${sourceQty}.`,
        );
      }
      const targetIdentity = getTCGCustomCollectionCardIdentity(normalizedTargetId, item.cardId, item.language);
      const targetCard = cards.find(
        (entry) => getTCGCustomCollectionCardIdentity(entry.collectionId, entry.cardId, entry.language) === targetIdentity,
      );
      const targetQty = targetCard ? (targetCard.quantity ?? 1) : 0;
      if (targetQty + moveQty > MAX_BINDER_CARD_QUANTITY) {
        throw new PublicCardError(
          422,
          'VALIDATION_ERROR',
          `Target binder quantity for ${item.cardId} (${item.language}) would exceed ${MAX_BINDER_CARD_QUANTITY}.`,
        );
      }
      plan.push({
        cardId: item.cardId,
        language: item.language,
        sourceCard,
        sourceQty,
        moveQty,
        targetQty,
      });
    }

    let nextBinderCards = [...cards];
    const now = new Date().toISOString();
    const moved: Array<{ cardId: string; language: TCGCardLanguage; quantity: number }> = [];

    for (const step of plan) {
      if (step.moveQty >= step.sourceQty) {
        nextBinderCards = removeTCGCustomCollectionCard(
          normalizedSourceId,
          step.cardId,
          step.language,
          nextBinderCards,
        );
      } else {
        const sourceIdentity = getTCGCustomCollectionCardIdentity(normalizedSourceId, step.cardId, step.language);
        nextBinderCards = nextBinderCards.map((entry) => (
          getTCGCustomCollectionCardIdentity(entry.collectionId, entry.cardId, entry.language) === sourceIdentity
            ? { ...entry, quantity: step.sourceQty - step.moveQty }
            : entry
        ));
      }

      const targetIdentity = getTCGCustomCollectionCardIdentity(normalizedTargetId, step.cardId, step.language);
      const targetIndex = nextBinderCards.findIndex(
        (entry) => getTCGCustomCollectionCardIdentity(entry.collectionId, entry.cardId, entry.language) === targetIdentity,
      );
      if (targetIndex >= 0) {
        nextBinderCards[targetIndex] = {
          ...nextBinderCards[targetIndex],
          quantity: step.targetQty + step.moveQty,
        };
      } else {
        nextBinderCards = addTCGCustomCollectionCard(collections, nextBinderCards, {
          collectionId: normalizedTargetId,
          cardId: step.cardId,
          language: step.language,
          cardName: step.sourceCard.cardName,
          addedAt: now,
          quantity: step.moveQty,
        });
      }
      moved.push({
        cardId: step.cardId,
        language: step.language,
        quantity: step.moveQty,
      });
    }

    const nextLayouts = normalizeLayoutsIfPresent(
      current.state.tcgCustomCollectionLayouts,
      collections,
      nextBinderCards,
    );

    return {
      nextState: {
        ...current.state,
        tcgCustomCollections: collections,
        tcgCustomCollectionCards: nextBinderCards,
        ...(nextLayouts ? { tcgCustomCollectionLayouts: nextLayouts } : {}),
      },
      result: {
        sourceBinder: toBinderSummary(sourceBinder, nextBinderCards),
        targetBinder: toBinderSummary(targetBinder, nextBinderCards),
        moved,
      },
    };
  });
}

const MAX_LAYOUT_METADATA_CARDS = 100;

export type BinderLayoutMoveMode = 'insert' | 'swap';

export interface BinderLayoutCardMetadata {
  localId: string;
  setId: string | null;
  setName: string | null;
  rarity: string | null;
  category: string | null;
  types: string[] | null;
  stage: string | null;
  evolveFrom: string | null;
  dexId: number[] | null;
  illustrator: string | null;
  image: string | null;
}

export interface BinderLayoutSlotCard {
  cardId: string;
  language: TCGCardLanguage;
  cardName: string;
  copyIndex: number;
  quantity: number;
  holdings: BinderCardHolding[];
  metadata?: BinderLayoutCardMetadata | null;
}

export interface BinderLayoutSlot {
  page: number;
  slot: number;
  position: number;
  occupied: boolean;
  card: BinderLayoutSlotCard | null;
}

export interface BinderLayoutPage {
  page: number;
  slots: BinderLayoutSlot[];
}

export interface BinderLayoutResult {
  binder: BinderSummary;
  gridPreset: TCGCustomCollectionGridPreset;
  dimensions: {
    columns: number;
    rows: number;
    capacity: number;
  };
  totalPockets: number;
  pageCount: number;
  snapshot: string;
  cardOrder: TCGCustomCollectionLayoutCardRef[];
  pages: BinderLayoutPage[];
}

function readNormalizedLayouts(
  state: TcgApiState,
  collections: readonly TCGCustomCollection[],
  cards: readonly TCGCustomCollectionCard[],
): TCGCustomCollectionLayout[] {
  return normalizeTCGCustomCollectionLayouts(
    state.tcgCustomCollectionLayouts ?? [],
    collections.map((collection) => collection.id),
    cards,
  ) ?? [];
}

function computeBinderLayoutSnapshot(
  binderId: string,
  layout: TCGCustomCollectionLayout,
  binderCards: readonly TCGCustomCollectionCard[],
): string {
  return sha256(JSON.stringify([binderId, layout.gridPreset, layout.cardOrder, binderCards]));
}

function isGridPresetValue(value: unknown): value is TCGCustomCollectionGridPreset {
  return value === '2x2' || value === '3x3' || value === '4x3' || value === '4x4';
}

function toBinderLayoutCardMetadata(card: CachedCard): BinderLayoutCardMetadata {
  return {
    localId: card.localId,
    setId: card.set?.id ?? null,
    setName: card.set?.name ?? null,
    rarity: card.rarity ?? null,
    category: card.category ?? null,
    types: card.types ?? null,
    stage: card.stage ?? null,
    evolveFrom: card.evolveFrom ?? null,
    dexId: card.dexId ?? null,
    illustrator: card.illustrator ?? null,
    image: card.image ?? card.imageUrl ?? null,
  };
}

async function fetchLayoutMetadataBounded(
  pairs: Array<{ cardId: string; language: TCGCardLanguage }>,
): Promise<Map<string, BinderLayoutCardMetadata | null>> {
  const unique = new Map<string, { cardId: string; language: TCGCardLanguage }>();
  for (const pair of pairs) {
    const key = `${pair.language}:${pair.cardId}`;
    if (!unique.has(key)) {
      unique.set(key, pair);
      if (unique.size >= MAX_LAYOUT_METADATA_CARDS) break;
    }
  }
  const entries = [...unique.entries()];
  const results = new Map<string, BinderLayoutCardMetadata | null>();
  let cursor = 0;

  async function worker() {
    while (cursor < entries.length) {
      const index = cursor;
      cursor += 1;
      const [key, { cardId, language }] = entries[index];
      try {
        const card = await getTCGCardCached(cardId, language);
        results.set(key, card ? toBinderLayoutCardMetadata(card) : null);
      } catch {
        results.set(key, null);
      }
    }
  }

  const workerCount = Math.min(CARD_FETCH_CONCURRENCY, entries.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

function upsertCollectionLayout(
  layouts: readonly TCGCustomCollectionLayout[],
  nextLayout: TCGCustomCollectionLayout,
  collections: readonly TCGCustomCollection[],
  cards: readonly TCGCustomCollectionCard[],
): TCGCustomCollectionLayout[] {
  const withoutTarget = layouts.filter((entry) => entry.collectionId !== nextLayout.collectionId);
  const normalized = normalizeTCGCustomCollectionLayouts(
    [...withoutTarget, nextLayout],
    collections.map((collection) => collection.id),
    cards,
  );
  if (!normalized) {
    throw new PublicCardError(422, 'INVALID_LAYOUT', 'The updated binder layout is invalid.');
  }
  if (!isTCGCustomCollectionLayoutWithinSyncBudget(normalized)) {
    throw new PublicCardError(422, 'LAYOUT_TOO_LARGE', 'The binder layout exceeds the sync budget.');
  }
  return normalized;
}

function validateAndExpandCardOrderInput(
  rawCardOrder: unknown[],
  binderCards: readonly TCGCustomCollectionCard[],
): TCGCustomCollectionLayoutCardRef[] {
  const expectedByIdentity = new Map<string, {
    desiredCopies: number;
    assigned: Set<number>;
    nextAutoIndex: number;
  }>();

  for (const card of binderCards) {
    const identity = `${card.language}\u001f${card.cardId}`;
    expectedByIdentity.set(identity, {
      desiredCopies: Math.max(1, card.quantity ?? 1),
      assigned: new Set<number>(),
      nextAutoIndex: 0,
    });
  }

  const expanded: TCGCustomCollectionLayoutCardRef[] = [];

  for (const rawEntry of rawCardOrder) {
    if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
      throw new PublicCardError(422, 'INVALID_LAYOUT', 'Each cardOrder entry must be an object.');
    }
    const candidate = rawEntry as Record<string, unknown>;
    const cardId = normalizeTcgCardId(candidate.cardId);
    const language = typeof candidate.language === 'string'
      ? normalizeTCGCardLanguage(candidate.language)
      : null;
    if (!cardId || !language || !isTCGCardLanguage(language)) {
      throw new PublicCardError(422, 'INVALID_LAYOUT', 'cardOrder contains an invalid cardId or language.');
    }

    const expected = expectedByIdentity.get(`${language}\u001f${cardId}`);
    if (!expected) {
      throw new PublicCardError(422, 'INVALID_LAYOUT', `Card ${cardId} (${language}) is not in this binder.`);
    }

    let copyCount = 1;
    if (candidate.copyCount !== undefined) {
      if (typeof candidate.copyCount !== 'number' || !Number.isSafeInteger(candidate.copyCount) || candidate.copyCount < 1) {
        throw new PublicCardError(422, 'INVALID_LAYOUT', 'copyCount must be a positive integer.');
      }
      copyCount = candidate.copyCount;
    }

    if (candidate.copyIndex !== undefined) {
      if (typeof candidate.copyIndex !== 'number' || !Number.isSafeInteger(candidate.copyIndex) || candidate.copyIndex < 0) {
        throw new PublicCardError(422, 'INVALID_LAYOUT', 'copyIndex must be a non-negative integer.');
      }
      for (let offset = 0; offset < copyCount; offset += 1) {
        const index = candidate.copyIndex + offset;
        if (index >= expected.desiredCopies) {
          throw new PublicCardError(422, 'INVALID_LAYOUT', `copyIndex ${index} is out of bounds for ${cardId} (${language}).`);
        }
        if (expected.assigned.has(index)) {
          throw new PublicCardError(422, 'INVALID_LAYOUT', `Duplicate copyIndex ${index} for ${cardId} (${language}).`);
        }
        expected.assigned.add(index);
      }
      expanded.push({
        cardId,
        language,
        copyIndex: candidate.copyIndex,
        ...(copyCount > 1 ? { copyCount } : {}),
      });
    } else {
      for (let offset = 0; offset < copyCount; offset += 1) {
        while (expected.assigned.has(expected.nextAutoIndex) && expected.nextAutoIndex < expected.desiredCopies) {
          expected.nextAutoIndex += 1;
        }
        if (expected.nextAutoIndex >= expected.desiredCopies) {
          throw new PublicCardError(422, 'INVALID_LAYOUT', `Too many copies specified for ${cardId} (${language}).`);
        }
        const index = expected.nextAutoIndex;
        expected.assigned.add(index);
        expected.nextAutoIndex += 1;
        expanded.push({ cardId, language, copyIndex: index });
      }
    }
  }

  for (const expected of expectedByIdentity.values()) {
    if (expected.assigned.size !== expected.desiredCopies) {
      throw new PublicCardError(422, 'INVALID_LAYOUT', 'cardOrder must include every copy of every card in the binder.');
    }
  }

  return expanded;
}

export async function getBinderLayout(
  state: TcgApiState,
  binderId: string,
  options: { page?: number; includeMetadata?: boolean } = {},
): Promise<BinderLayoutResult> {
  if (!isUuid(binderId)) {
    throw new PublicCardError(404, 'NOT_FOUND', 'Binder not found.');
  }
  const normalizedBinderId = binderId.toLowerCase();
  const { collections, cards } = readNormalizedBinders(state);
  const binder = collections.find((collection) => collection.id === normalizedBinderId);
  if (!binder) {
    throw new PublicCardError(404, 'NOT_FOUND', 'Binder not found.');
  }

  const layouts = readNormalizedLayouts(state, collections, cards);
  const layout = getTCGCustomCollectionLayout(normalizedBinderId, layouts, cards);
  const dimensions = getTCGCustomCollectionGridDimensions(layout.gridPreset);
  const totalPockets = getTCGCustomCollectionLayoutCardCount(layout.cardOrder);
  const pageCount = Math.max(1, Math.ceil(totalPockets / dimensions.capacity));

  if (options.page !== undefined) {
    if (!Number.isSafeInteger(options.page) || options.page < 1 || options.page > pageCount) {
      throw new PublicCardError(422, 'VALIDATION_ERROR', `page must be an integer between 1 and ${pageCount}.`);
    }
  }

  const binderCards = cards.filter((card) => card.collectionId === normalizedBinderId);
  const binderCardMap = new Map<string, TCGCustomCollectionCard>(
    binderCards.map((card) => [`${card.language}\u001f${card.cardId}`, card]),
  );
  const holdingsMap = buildHoldingsMap(state);
  const snapshot = computeBinderLayoutSnapshot(normalizedBinderId, layout, binderCards);

  const pageNumbers = options.page !== undefined
    ? [options.page]
    : Array.from({ length: pageCount }, (_, index) => index + 1);

  const rawPages = pageNumbers.map((pageNumber) => ({
    pageNumber,
    data: getTCGCustomCollectionLayoutPage(layout, pageNumber),
  }));

  const includeMetadata = options.includeMetadata === true;
  const metadataMap = includeMetadata
    ? await fetchLayoutMetadataBounded(
      rawPages.flatMap(({ data }) => data.cardOrder.map((ref) => ({ cardId: ref.cardId, language: ref.language }))),
    )
    : new Map<string, BinderLayoutCardMetadata | null>();

  const pages: BinderLayoutPage[] = rawPages.map(({ pageNumber, data }) => {
    const slots: BinderLayoutSlot[] = Array.from({ length: dimensions.capacity }, (_, slotIndex) => {
      const slot = slotIndex + 1;
      const position = (pageNumber - 1) * dimensions.capacity + slotIndex;
      const ref = data.cardOrder[slotIndex];
      if (!ref) {
        return {
          page: pageNumber,
          slot,
          position,
          occupied: false,
          card: null,
        };
      }
      const key = `${ref.language}\u001f${ref.cardId}`;
      const binderCard = binderCardMap.get(key);
      const metadataKey = `${ref.language}:${ref.cardId}`;
      return {
        page: pageNumber,
        slot,
        position,
        occupied: true,
        card: {
          cardId: ref.cardId,
          language: ref.language,
          cardName: binderCard?.cardName ?? ref.cardId,
          copyIndex: ref.copyIndex ?? 0,
          quantity: binderCard?.quantity ?? 1,
          holdings: holdingsMap.get(key) ?? [],
          ...(includeMetadata ? { metadata: metadataMap.get(metadataKey) ?? null } : {}),
        },
      };
    });
    return { page: pageNumber, slots };
  });

  return {
    binder: toBinderSummary(binder, cards),
    gridPreset: layout.gridPreset,
    dimensions,
    totalPockets,
    pageCount,
    snapshot,
    cardOrder: layout.cardOrder,
    pages,
  };
}

export async function moveBinderCard(
  sql: PostgresSql,
  userId: string,
  keyId: string,
  binderId: string,
  input: {
    cardId: unknown;
    language: unknown;
    copyIndex?: unknown;
    targetPage: unknown;
    targetSlot: unknown;
    mode?: unknown;
    expectedSnapshot?: unknown;
  },
): Promise<{
  layout: BinderLayoutResult;
  move: {
    sourceIndex: number;
    destinationIndex: number;
    mode: BinderLayoutMoveMode;
    swappedWith: TCGCustomCollectionLayoutCardRef | null;
  };
  updatedAt: string;
}> {
  if (!isUuid(binderId)) {
    throw new PublicCardError(404, 'NOT_FOUND', 'Binder not found.');
  }
  const normalizedBinderId = binderId.toLowerCase();
  const cardId = parseCardId(input.cardId);
  const language = parseLanguage(input.language);

  const copyIndex = input.copyIndex === undefined ? 0 : input.copyIndex;
  if (typeof copyIndex !== 'number' || !Number.isSafeInteger(copyIndex) || copyIndex < 0) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'copyIndex must be a non-negative integer.');
  }

  const rawMode = input.mode === undefined ? 'insert' : input.mode;
  if (rawMode !== 'insert' && rawMode !== 'swap') {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'mode must be insert or swap.');
  }
  const mode: BinderLayoutMoveMode = rawMode;

  if (typeof input.targetPage !== 'number' || !Number.isSafeInteger(input.targetPage) || input.targetPage < 1) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'targetPage must be a positive integer.');
  }
  const targetPage = input.targetPage;

  if (typeof input.targetSlot !== 'number' || !Number.isSafeInteger(input.targetSlot) || input.targetSlot < 1) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'targetSlot must be a positive integer.');
  }
  const targetSlot = input.targetSlot;

  if (input.expectedSnapshot !== undefined && typeof input.expectedSnapshot !== 'string') {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'expectedSnapshot must be a string.');
  }
  const expectedSnapshot = input.expectedSnapshot;

  const persisted = await persistBinderState(sql, userId, keyId, (current) => {
    const { collections, cards } = readNormalizedBinders(current.state);
    const binder = collections.find((collection) => collection.id === normalizedBinderId);
    if (!binder) {
      throw new PublicCardError(404, 'NOT_FOUND', 'Binder not found.');
    }

    const layouts = readNormalizedLayouts(current.state, collections, cards);
    const layout = getTCGCustomCollectionLayout(normalizedBinderId, layouts, cards);
    const dimensions = getTCGCustomCollectionGridDimensions(layout.gridPreset);
    if (targetSlot > dimensions.capacity) {
      throw new PublicCardError(422, 'VALIDATION_ERROR', `targetSlot must be between 1 and ${dimensions.capacity}.`);
    }

    const binderCards = cards.filter((card) => card.collectionId === normalizedBinderId);
    const currentSnapshot = computeBinderLayoutSnapshot(normalizedBinderId, layout, binderCards);
    if (expectedSnapshot !== undefined && expectedSnapshot !== currentSnapshot) {
      throw new PublicCardError(409, 'CONFLICT', 'The binder layout has changed since the expected snapshot.');
    }

    const totalPockets = getTCGCustomCollectionLayoutCardCount(layout.cardOrder);
    const pageCount = Math.max(1, Math.ceil(totalPockets / dimensions.capacity));
    if (targetPage > pageCount) {
      throw new PublicCardError(422, 'VALIDATION_ERROR', `targetPage must be between 1 and ${pageCount}.`);
    }

    const movingCard: TCGCustomCollectionLayoutCardRef = { cardId, language, copyIndex };
    if (getTCGCustomCollectionLayoutCardIndex(layout.cardOrder, movingCard) < 0) {
      throw new PublicCardError(404, 'NOT_FOUND', 'Card copy not found in binder layout.');
    }

    const requestedIndex = (targetPage - 1) * dimensions.capacity + (targetSlot - 1);
    let nextCardOrder: TCGCustomCollectionLayoutCardRef[];
    let sourceIndex: number;
    let destinationIndex: number;
    let swappedWith: TCGCustomCollectionLayoutCardRef | null = null;

    if (mode === 'swap' && requestedIndex < totalPockets) {
      const swapped = swapTCGCustomCollectionLayoutCards(layout.cardOrder, movingCard, requestedIndex);
      if (!swapped) {
        throw new PublicCardError(404, 'NOT_FOUND', 'Card copy not found in binder layout.');
      }
      nextCardOrder = swapped.cardOrder;
      sourceIndex = swapped.sourceIndex;
      destinationIndex = swapped.destinationIndex;
      swappedWith = swapped.swappedWith;
    } else {
      const targetIndex = mode === 'swap' ? totalPockets - 1 : requestedIndex;
      const moved = moveTCGCustomCollectionLayoutCard(layout.cardOrder, movingCard, targetIndex);
      if (!moved) {
        throw new PublicCardError(404, 'NOT_FOUND', 'Card copy not found in binder layout.');
      }
      nextCardOrder = moved.cardOrder;
      sourceIndex = moved.sourceIndex;
      destinationIndex = moved.destinationIndex;
    }

    const nextLayouts = upsertCollectionLayout(
      layouts,
      {
        collectionId: normalizedBinderId,
        gridPreset: layout.gridPreset,
        cardOrder: nextCardOrder,
      },
      collections,
      cards,
    );

    const nextState: TcgApiState = {
      ...current.state,
      tcgCustomCollections: collections,
      tcgCustomCollectionCards: cards,
      tcgCustomCollectionLayouts: nextLayouts,
    };

    return {
      nextState,
      result: {
        nextState,
        move: {
          sourceIndex,
          destinationIndex,
          mode,
          swappedWith,
        },
      },
    };
  });

  const layout = await getBinderLayout(persisted.nextState, normalizedBinderId);
  return {
    layout,
    move: persisted.move,
    updatedAt: persisted.updatedAt,
  };
}

export async function setBinderLayout(
  sql: PostgresSql,
  userId: string,
  keyId: string,
  binderId: string,
  input: {
    gridPreset?: unknown;
    cardOrder?: unknown;
    expectedSnapshot?: unknown;
  },
): Promise<{
  layout: BinderLayoutResult;
  updatedAt: string;
}> {
  if (!isUuid(binderId)) {
    throw new PublicCardError(404, 'NOT_FOUND', 'Binder not found.');
  }
  const normalizedBinderId = binderId.toLowerCase();

  const hasGridPreset = input.gridPreset !== undefined;
  const hasCardOrder = input.cardOrder !== undefined;
  if (!hasGridPreset && !hasCardOrder) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'At least one of gridPreset or cardOrder is required.');
  }

  if (hasGridPreset && !isGridPresetValue(input.gridPreset)) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'gridPreset must be 2x2, 3x3, 4x3, or 4x4.');
  }
  const nextGridPreset = hasGridPreset ? (input.gridPreset as TCGCustomCollectionGridPreset) : undefined;

  if (hasCardOrder && !Array.isArray(input.cardOrder)) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'cardOrder must be an array.');
  }
  const rawCardOrder = hasCardOrder ? (input.cardOrder as unknown[]) : undefined;

  if (input.expectedSnapshot !== undefined && typeof input.expectedSnapshot !== 'string') {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'expectedSnapshot must be a string.');
  }
  const expectedSnapshot = input.expectedSnapshot;

  const persisted = await persistBinderState(sql, userId, keyId, (current) => {
    const { collections, cards } = readNormalizedBinders(current.state);
    const binder = collections.find((collection) => collection.id === normalizedBinderId);
    if (!binder) {
      throw new PublicCardError(404, 'NOT_FOUND', 'Binder not found.');
    }

    const layouts = readNormalizedLayouts(current.state, collections, cards);
    const currentLayout = getTCGCustomCollectionLayout(normalizedBinderId, layouts, cards);
    const binderCards = cards.filter((card) => card.collectionId === normalizedBinderId);
    const currentSnapshot = computeBinderLayoutSnapshot(normalizedBinderId, currentLayout, binderCards);

    if (expectedSnapshot !== undefined && expectedSnapshot !== currentSnapshot) {
      throw new PublicCardError(409, 'CONFLICT', 'The binder layout has changed since the expected snapshot.');
    }

    const nextCardOrder = rawCardOrder !== undefined
      ? validateAndExpandCardOrderInput(rawCardOrder, binderCards)
      : currentLayout.cardOrder;

    const nextLayouts = upsertCollectionLayout(
      layouts,
      {
        collectionId: normalizedBinderId,
        gridPreset: nextGridPreset ?? currentLayout.gridPreset,
        cardOrder: nextCardOrder,
      },
      collections,
      cards,
    );

    const nextState: TcgApiState = {
      ...current.state,
      tcgCustomCollections: collections,
      tcgCustomCollectionCards: cards,
      tcgCustomCollectionLayouts: nextLayouts,
    };

    return {
      nextState,
      result: { nextState },
    };
  });

  const layout = await getBinderLayout(persisted.nextState, normalizedBinderId);
  return {
    layout,
    updatedAt: persisted.updatedAt,
  };
}
