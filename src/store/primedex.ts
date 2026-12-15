import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { get as idbGet, set as idbSet, del as idbDel } from 'idb-keyval';
import { getLanguageId as getResolvedLanguageId, isSupportedLanguage } from '@/lib/languages';
import { applyThemeToDocument, persistThemePreference } from '@/lib/theme';
import {
  adjustTCGCollectionVariantQuantity as adjustCollectionVariantQuantity,
  assignLegacyTCGSetToCollection,
  copyTCGLegacyOwnedCards,
  countPhysicalTCGCards,
  createTCGCollection,
  decodeTCGCollectionCardKey,
  decodeTCGCollectionKey,
  deriveTCGOwnedCardIds,
  encodeTCGCollectionCardKey,
  getTCGCollectionCardIdentity,
  getTCGCollectionCardQuantity,
  getTCGCollectionCardOwnerships,
  isTCGCollectionCardOwned,
  isValidTCGCollectionKey,
  qualifyTCGCollectionCardVariant,
  removeTCGCollectionCard,
  setTCGCollectionVariantQuantity,
  transferTCGCollectionCards as transferCollectionCards,
  type TCGCollectionVariant,
  MAX_TCG_COLLECTION_PHYSICAL_CARDS,
  TCG_COLLECTION_MODEL_VERSION,
} from '@/lib/tcg-collections';
import {
  addTCGCustomCollectionCard as addCustomCollectionCard,
  createTCGCustomCollection as createCustomCollection,
  editTCGCustomCollection as editCustomCollection,
  compressTCGCustomCollectionLayoutCardRefs,
  getTCGCustomCollectionLayout,
  isTCGCustomCollectionLayoutWithinSyncBudget,
  normalizeTCGCustomCollectionLayouts,
  removeTCGCustomCollectionCard as removeCustomCollectionCard,
} from '@primedex/core/lib/tcg-custom-collections';
import {
  DEFAULT_TCG_CARD_LANGUAGE,
  normalizeTCGCardLanguage,
  persistTCGBrowseLanguageCookie,
  type TCGCardLanguage,
} from '@/lib/tcg-language';
import {
  DEFAULT_TCG_DISPLAY_CURRENCY,
  normalizeTCGDisplayCurrency,
  type TCGDisplayCurrency,
} from '@/lib/tcg-currency';
import type { TCGSavedSearch, TCGUserCardEntry, TCGDeck } from '@/types/tcg';
import type {
  TCGCustomCollection,
  TCGCustomCollectionCard,
  TCGCustomCollectionGridPreset,
  TCGCustomCollectionLayout,
  TCGCustomCollectionLayoutCardRef,
} from '@primedex/core/lib/tcg-custom-collections';
import type { NuzlockeRun, NuzlockeEncounter, NuzlockeEncounterStatus } from '@/types/nuzlocke';
import type { QuizSession, ActivityAction } from '@/types/dashboard';
import { hasSyncAccess, requestSyncAccess, type SyncAccessRequest } from './sync-access';
import { createResilientStorage, PERSISTENCE_ERROR_EVENT } from './persistence';
import { MAX_TCG_INVESTMENTS, normalizeTCGInvestment, type TCGInvestment } from '@primedex/core/lib/tcg-investments';

const isIndexedDbAvailable = (): boolean =>
  typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';

function getLocalStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const storage = createResilientStorage({
  getLocalStorage,
  idbAvailable: isIndexedDbAvailable,
  idb: {
    get: idbGet,
    set: idbSet,
    del: idbDel,
  },
  onPersistenceError: () => {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(PERSISTENCE_ERROR_EVENT));
  },
});

function sortTCGCustomCollectionLayouts(layouts: readonly TCGCustomCollectionLayout[]): TCGCustomCollectionLayout[] {
  return [...layouts].sort((left, right) => left.collectionId.localeCompare(right.collectionId));
}

export type Theme = 'light' | 'dark' | 'system';

export function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark' || value === 'system';
}

export interface PrimeDexStore {
  favorites: number[];
  addFavorite: (id: number) => void;
  removeFavorite: (id: number) => void;
  isFavorite: (id: number) => boolean;

  caughtPokemon: number[];
  toggleCaught: (id: number) => void;
  isCaught: (id: number) => boolean;
  showCaughtOnly: 'all' | 'caught' | 'uncaught';
  setShowCaughtOnly: (mode: 'all' | 'caught' | 'uncaught') => void;

  searchTerm: string;
  setSearchTerm: (term: string) => void;

  selectedTypes: string[];
  setSelectedTypes: (types: string[]) => void;
  toggleType: (type: string) => void;

  selectedGeneration: number | null;
  setSelectedGeneration: (gen: number | null) => void;

  selectedEggGroups: string[];
  setSelectedEggGroups: (groups: string[]) => void;
  toggleEggGroup: (group: string) => void;

  selectedColors: string[];
  setSelectedColors: (colors: string[]) => void;
  toggleColor: (color: string) => void;

  selectedShapes: string[];
  setSelectedShapes: (shapes: string[]) => void;
  toggleShape: (shape: string) => void;

  isLegendary: boolean | null;
  setIsLegendary: (isLegendary: boolean | null) => void;

  isMythical: boolean | null;
  setIsMythical: (isMythical: boolean | null) => void;

  minBaseStats: number;
  setMinBaseStats: (min: number) => void;

  minAttack: number;
  setMinAttack: (min: number) => void;
  minDefense: number;
  setMinDefense: (min: number) => void;
  minSpeed: number;
  setMinSpeed: (min: number) => void;
  minHp: number;
  setMinHp: (min: number) => void;

  heightRange: [number, number];
  setHeightRange: (range: [number, number]) => void;

  weightRange: [number, number];
  setWeightRange: (range: [number, number]) => void;

  selectedRegion: string | null;
  setSelectedRegion: (region: string | null) => void;

  showFavoritesOnly: boolean;
  setShowFavoritesOnly: (show: boolean) => void;

  sortBy: 'id-asc' | 'id-desc' | 'name-asc' | 'name-desc' | 'height-asc' | 'height-desc' | 'weight-asc' | 'weight-desc';
  setSortBy: (sort: 'id-asc' | 'id-desc' | 'name-asc' | 'name-desc' | 'height-asc' | 'height-desc' | 'weight-asc' | 'weight-desc') => void;

  // Comparison
  compareList: number[];
  addToCompare: (id: number) => void;
  removeFromCompare: (id: number) => void;
  isInCompare: (id: number) => boolean;
  clearCompare: () => void;

  // TCG
  tcgCompareList: string[];
  addTCGCompare: (cardId: string) => void;
  removeTCGCompare: (cardId: string) => void;
  isTCGCompared: (cardId: string) => boolean;
  clearTCGCompare: () => void;

  tcgOwnedCards: string[];
  tcgWishlistCards: string[];
  tcgActiveSets: string[];
  tcgBrowseLanguage: TCGCardLanguage;
  tcgCollections: string[];
  tcgCollectionCards: string[];
  tcgActiveCollections: string[];
  tcgLegacyOwnedCards: string[];
  tcgCollectionModelVersion: 1 | 2 | typeof TCG_COLLECTION_MODEL_VERSION;
  tcgCustomCollections: TCGCustomCollection[];
  tcgCustomCollectionCards: TCGCustomCollectionCard[];
  tcgCustomCollectionLayouts: TCGCustomCollectionLayout[];
  tcgInvestments: TCGInvestment[];
  saveTCGInvestment: (input: Omit<TCGInvestment, 'id' | 'createdAt' | 'updatedAt'>, id?: string, creationId?: string) => string | null;
  deleteTCGInvestment: (id: string) => boolean;
  createTCGCustomCollection: (name: string, description?: string) => string;
  editTCGCustomCollection: (collectionId: string, name: string, description?: string) => boolean;
  deleteTCGCustomCollection: (collectionId: string) => boolean;
  addTCGCustomCollectionCard: (collectionId: string, card: Pick<TCGCustomCollectionCard, 'cardId' | 'language' | 'cardName'>) => boolean;
  addTCGCustomCollectionCards: (collectionId: string, cards: Array<Pick<TCGCustomCollectionCard, 'cardId' | 'language' | 'cardName'> & { quantity?: number }>) => number;
  setTCGCustomCollectionCardQuantity: (collectionId: string, cardId: string, language: TCGCustomCollectionCard['language'], quantity: number) => boolean;
  removeTCGCustomCollectionCard: (collectionId: string, cardId: string, language: TCGCustomCollectionCard['language']) => boolean;
  setTCGCustomCollectionGridPreset: (collectionId: string, gridPreset: TCGCustomCollectionGridPreset) => boolean;
  reorderTCGCustomCollectionCards: (collectionId: string, cardOrder: readonly TCGCustomCollectionLayoutCardRef[]) => boolean;
  setTCGBrowseLanguage: (language: TCGCardLanguage) => void;
  createTCGCollection: (setId: string, language?: TCGCardLanguage) => string;
  addTCGCollectionCard: (collectionKey: string, cardId: string) => void;
  mergeTCGDemoCollectionCards: (collectionKey: string, cardIds: string[]) => string[] | null;
  removeTCGCollectionCard: (collectionKey: string, cardId: string) => void;
  transferTCGCollectionCards: (sourceCollectionKey: string, targetCollectionKey: string) => boolean;
  setTCGCollectionVariantQuantity: (collectionKey: string, cardId: string, variant: import('@/lib/tcg-collections').TCGCollectionVariant, quantity: number) => void;
  addTCGCollectionVariantQuantities: (collectionKey: string, additions: Array<{ cardId: string; variant: import('@/lib/tcg-collections').TCGPhysicalVariant; quantity: number }>) => boolean;
  restoreTCGCollectionVariantQuantities: (collectionKey: string, changes: Array<{ cardId: string; variant: import('@/lib/tcg-collections').TCGPhysicalVariant; expectedQuantity: number; previousQuantity: number }>, collectionWasRegistered: boolean) => boolean;
  adjustTCGCollectionVariantQuantity: (collectionKey: string, cardId: string, variant: import('@/lib/tcg-collections').TCGCollectionVariant, delta: number) => void;
  qualifyTCGCollectionCardVariant: (collectionKey: string, cardId: string, variant: import('@/lib/tcg-collections').TCGPhysicalVariant) => void;
  toggleTCGCollectionCard: (collectionKey: string, cardId: string) => void;
  isTCGCollectionCardOwned: (collectionKey: string, cardId: string) => boolean;
  toggleTCGActiveCollection: (collectionKey: string) => void;
  isTCGActiveCollection: (collectionKey: string) => boolean;
  assignLegacyTCGSetLanguage: (setId: string, language: TCGCardLanguage) => string;
  getTCGPhysicalCardCount: () => number;
  toggleTCGOwned: (cardId: string, collectionKey?: string) => void;
  toggleTCGWishlist: (cardId: string) => void;
  toggleTCGActiveSet: (setId: string) => void;
  isTCGOwned: (cardId: string) => boolean;
  isTCGWishlist: (cardId: string) => boolean;
  isTCGActiveSet: (setId: string) => boolean;

  tcgSavedSearches: TCGSavedSearch[];
  saveTCGSearch: (search: TCGSavedSearch) => void;
  removeTCGSavedSearch: (id: string) => void;
  clearTCGSavedSearches: () => void;

  tcgCardNotes: TCGUserCardEntry[];
  upsertTCGCardNote: (entry: TCGUserCardEntry) => void;
  removeTCGCardNote: (cardId: string) => void;

  tcgDecks: TCGDeck[];
  createTCGDeck: (name: string) => string;
  deleteTCGDeck: (deckId: string) => void;
  renameTCGDeck: (deckId: string, name: string) => void;
  addCardToTCGDeck: (deckId: string, cardId: string, isEnergy: boolean) => void;
  removeCardFromTCGDeck: (deckId: string, cardId: string) => void;

  nuzlockeRuns: NuzlockeRun[];
  createNuzlockeRun: (name: string, game: string) => string;
  deleteNuzlockeRun: (runId: string) => void;
  addNuzlockeEncounter: (runId: string, encounter: Omit<NuzlockeEncounter, 'id' | 'caughtAt'>) => void;
  updateNuzlockeEncounterStatus: (runId: string, encounterId: string, status: NuzlockeEncounterStatus) => void;
  removeNuzlockeEncounter: (runId: string, encounterId: string) => void;

  // Team
  team: number[];
  addToTeam: (id: number) => void;
  removeFromTeam: (id: number) => void;
  isInTeam: (id: number) => boolean;
  clearTeam: () => void;

  // History
  history: { id: number, name: string }[];
  addToHistory: (pokemon: { id: number, name: string }) => void;
  clearHistory: () => void;

  // Viewed types (for type explorer badge)
  viewedTypes: string[];
  addViewedType: (type: string) => void;

  // Badges
  badges: string[];
  addBadge: (badgeId: string) => void;
  hasBadge: (badgeId: string) => boolean;

  // Weekly Quest
  weeklyQuestClaimedWeek: number | null;
  claimWeeklyQuest: () => void;
  hasClaimedWeeklyQuest: (weekNumber: number) => boolean;

  resetFilters: () => void;

  // Dashboard / Activity tracking
  quizHistory: QuizSession[];
  addQuizSession: (session: QuizSession) => void;
  currentStreak: number;
  bestStreak: number;
  totalQuizCorrect: number;
  visitCount: number;
  lastVisitDate: string | null;
  incrementVisit: () => void;
  viewCount: Record<number, number>;
  incrementViewCount: (id: number) => void;
  recentActions: ActivityAction[];
  addAction: (action: ActivityAction) => void;

  // Quiz
  quizHighScores: {
    classic: number;
    silhouette: number;
    stats: number;
    timeAttack: number;
  };
  updateQuizHighScore: (mode: 'classic' | 'silhouette' | 'stats' | 'timeAttack', score: number) => void;

  // Settings
  isSettingsOpen: boolean;
  toggleSettings: () => void;
  soundEnabled: boolean;
  toggleSound: () => void;
  tcgDisplayCurrency: TCGDisplayCurrency;
  setTCGDisplayCurrency: (currency: TCGDisplayCurrency) => void;
  animatedSprites: boolean;
  toggleAnimatedSprites: () => void;

  // Theme
  theme: Theme;
  setTheme: (theme: Theme) => void;

  // Language
  language: string;
  setLanguage: (lang: string) => void;
  getLanguageId: () => number;
  systemLanguage: string;
  setSystemLanguage: (lang: string) => void;

  // Hydration state
  _hasHydrated: boolean;
  setHasHydrated: (state: boolean) => void;
}

/**
 * Keys that make up the remote user snapshot. These fields are read from and
 * written to the authenticated user's PostgreSQL `user_state` row; they are no
 * longer persisted as an anonymous browser-first snapshot.
 */
export const SYNCED_KEYS = [
  'favorites',
  'caughtPokemon',
  'showCaughtOnly',
  'selectedTypes',
  'selectedGeneration',
  'selectedEggGroups',
  'selectedColors',
  'selectedShapes',
  'isLegendary',
  'isMythical',
  'minBaseStats',
  'minAttack',
  'minDefense',
  'minSpeed',
  'minHp',
  'heightRange',
  'weightRange',
  'selectedRegion',
  'showFavoritesOnly',
  'sortBy',
  'compareList',
  'tcgCompareList',
  'tcgOwnedCards',
  'tcgBrowseLanguage',
  'tcgCollections',
  'tcgCollectionCards',
  'tcgActiveCollections',
  'tcgLegacyOwnedCards',
  'tcgCollectionModelVersion',
  'tcgCustomCollections',
  'tcgCustomCollectionCards',
  'tcgCustomCollectionLayouts',
  'tcgInvestments',
  'tcgWishlistCards',
  'tcgActiveSets',
  'tcgSavedSearches',
  'tcgCardNotes',
  'tcgDecks',
  'nuzlockeRuns',
  'team',
  'history',
  'badges',
  'quizHighScores',
  'quizHistory',
  'currentStreak',
  'bestStreak',
  'totalQuizCorrect',
  'visitCount',
  'lastVisitDate',
  'viewCount',
  'recentActions',
  'viewedTypes',
  'soundEnabled',
  'animatedSprites',
  'tcgDisplayCurrency',
  'theme',
  'weeklyQuestClaimedWeek',
] as const;

export type SyncedKey = (typeof SYNCED_KEYS)[number];
export type PersistedState = Pick<PrimeDexStore, SyncedKey>;

/**
 * View filters and display preferences shape the public browsing experience
 * but hold no user-owned data, so they are applied locally even before the
 * sync bridge is ready (including for signed-out visitors). Shared filter
 * URLs such as /pokedex?types=fire must keep working without an account.
 * They remain part of SYNCED_KEYS so signed-in accounts still sync them.
 */
export const LOCAL_PREFERENCE_KEYS = [
  'showCaughtOnly',
  'selectedTypes',
  'selectedGeneration',
  'selectedEggGroups',
  'selectedColors',
  'selectedShapes',
  'isLegendary',
  'isMythical',
  'minBaseStats',
  'minAttack',
  'minDefense',
  'minSpeed',
  'minHp',
  'heightRange',
  'weightRange',
  'selectedRegion',
  'showFavoritesOnly',
  'sortBy',
  'soundEnabled',
  'animatedSprites',
  'tcgBrowseLanguage',
  'tcgDisplayCurrency',
] as const;

export type LocalPreferenceKey = (typeof LOCAL_PREFERENCE_KEYS)[number];

const SYNCED_KEY_SET = new Set<string>(SYNCED_KEYS);
// Theme is also a display preference: it works before authentication.
const UNGATED_KEY_SET = new Set<string>([...LOCAL_PREFERENCE_KEYS, 'theme']);
const ONLINE_STATE_STORAGE_KEY = 'primedex-online-session';

function updateTCGCollectionVariantQuantity(
  state: PrimeDexStore,
  collectionKey: string,
  cardId: string,
  variant: TCGCollectionVariant,
  mode: 'set' | 'adjust',
  value: number,
): PrimeDexStore | Partial<PrimeDexStore> {
  if (!isValidTCGCollectionKey(collectionKey) || typeof cardId !== 'string' || !Number.isInteger(value)) return state;
  const identity = getTCGCollectionCardIdentity(collectionKey, cardId, variant);
  if (!identity) return state;
  if (mode === 'set' && (value < 0 || value > MAX_TCG_COLLECTION_PHYSICAL_CARDS)) return state;

  const normalizedCardId = cardId.trim().toLowerCase();
  const targetCardId = identity.slice(collectionKey.length + 1, identity.lastIndexOf('|'));

  // Fast single-pass path when all persisted entries are already canonical
  // `tcg2:<lang>:<setId>|<cardId>|<variant>|<qty>` tokens. Falls back to the
  // full core normalizer if any legacy or unnormalized entry is encountered.
  let isCanonical = true;
  const seenIdentities = new Set<string>();
  let targetIndex = -1;
  let currentQuantity = 0;
  let totalCollectionCount = 0;
  let collectionHasOtherCards = false;
  const ownedSet = new Set<string>();
  const ownedCards: string[] = [];

  for (let i = 0; i < state.tcgCollectionCards.length; i += 1) {
    const entry = state.tcgCollectionCards[i];
    if (typeof entry !== 'string' || !entry.startsWith('tcg2:') || entry !== entry.toLowerCase()) {
      isCanonical = false;
      break;
    }
    const p1 = entry.indexOf('|');
    if (p1 <= 5) { isCanonical = false; break; }
    const p2 = entry.indexOf('|', p1 + 1);
    if (p2 <= p1 + 1) { isCanonical = false; break; }
    const p3 = entry.indexOf('|', p2 + 1);
    if (p3 <= p2 + 1 || entry.indexOf('|', p3 + 1) !== -1) { isCanonical = false; break; }
    const variantPart = entry.slice(p2 + 1, p3);
    if (variantPart !== 'normal' && variantPart !== 'reverse' && variantPart !== 'holo' && variantPart !== 'unspecified') {
      isCanonical = false;
      break;
    }
    const qtyStr = entry.slice(p3 + 1);
    const qty = Number(qtyStr);
    if (!Number.isInteger(qty) || qty <= 0 || qty > MAX_TCG_COLLECTION_PHYSICAL_CARDS || String(qty) !== qtyStr) {
      isCanonical = false;
      break;
    }
    const entryIdentity = entry.slice(0, p3);
    if (seenIdentities.has(entryIdentity)) {
      isCanonical = false;
      break;
    }
    seenIdentities.add(entryIdentity);
    totalCollectionCount += qty;
    if (totalCollectionCount > MAX_TCG_COLLECTION_PHYSICAL_CARDS) {
      isCanonical = false;
      break;
    }

    if (entryIdentity === identity) {
      targetIndex = i;
      currentQuantity = qty;
    } else {
      if (entry.slice(0, p1) === collectionKey) collectionHasOtherCards = true;
      const entryCardId = entry.slice(p1 + 1, p2);
      if (!ownedSet.has(entryCardId)) {
        ownedSet.add(entryCardId);
        ownedCards.push(entryCardId);
      }
    }
  }

  if (isCanonical) {
    const nextQuantity = mode === 'set' ? value : currentQuantity + value;
    if (nextQuantity < 0 || nextQuantity > MAX_TCG_COLLECTION_PHYSICAL_CARDS) return state;
    if (mode === 'set' && nextQuantity === 0 && currentQuantity === 0) return state;
    if (mode === 'adjust' && nextQuantity === currentQuantity) return state;

    const copiedLegacy = state.tcgLegacyOwnedCards.length > 0
      ? copyTCGLegacyOwnedCards(state.tcgLegacyOwnedCards)
      : [];
    const hasLegacyMatch = copiedLegacy.some((id) => id.toLowerCase() === normalizedCardId);
    const removedLegacyQuantity = nextQuantity > 0 && hasLegacyMatch ? 1 : 0;
    const otherQuantity = totalCollectionCount + copiedLegacy.length - currentQuantity - removedLegacyQuantity;
    if (otherQuantity + nextQuantity > MAX_TCG_COLLECTION_PHYSICAL_CARDS) return state;

    let collectionCards: string[];
    if (nextQuantity === 0) {
      collectionCards = state.tcgCollectionCards.slice();
      collectionCards.splice(targetIndex, 1);
    } else {
      const nextToken = `${identity}|${nextQuantity}`;
      if (targetIndex !== -1) {
        collectionCards = state.tcgCollectionCards.slice();
        collectionCards[targetIndex] = nextToken;
      } else {
        collectionCards = [...state.tcgCollectionCards, nextToken];
      }
      if (!ownedSet.has(targetCardId)) {
        ownedSet.add(targetCardId);
        ownedCards.push(targetCardId);
      }
    }

    const legacyOwnedCards = nextQuantity > 0 && hasLegacyMatch
      ? state.tcgLegacyOwnedCards.filter((id) => id.trim().toLowerCase() !== normalizedCardId)
      : state.tcgLegacyOwnedCards;
    if (legacyOwnedCards.length > 0) {
      for (const legacyEntry of copiedLegacy) {
        const lower = legacyEntry.toLowerCase();
        if (nextQuantity > 0 && lower === normalizedCardId) continue;
        if (!ownedSet.has(lower)) {
          ownedSet.add(lower);
          ownedCards.push(lower);
        }
      }
    }

    const collectionHasCards = collectionHasOtherCards || nextQuantity > 0;
    return {
      tcgCollections: state.tcgCollections.includes(collectionKey) ? state.tcgCollections : [...state.tcgCollections, collectionKey],
      tcgActiveCollections: collectionHasCards
        ? state.tcgActiveCollections.includes(collectionKey) ? state.tcgActiveCollections : [...state.tcgActiveCollections, collectionKey]
        : state.tcgActiveCollections.filter((key) => key !== collectionKey),
      tcgCollectionCards: collectionCards,
      tcgLegacyOwnedCards: legacyOwnedCards,
      tcgOwnedCards: ownedCards,
      tcgCollectionModelVersion: TCG_COLLECTION_MODEL_VERSION,
    };
  }

  const slowCurrentQuantity = getTCGCollectionCardQuantity(collectionKey, cardId, variant, state.tcgCollectionCards);
  const nextQuantity = mode === 'set' ? value : slowCurrentQuantity + value;
  if (nextQuantity < 0 || nextQuantity > MAX_TCG_COLLECTION_PHYSICAL_CARDS) return state;
  if (mode === 'set' && nextQuantity === 0 && slowCurrentQuantity === 0) return state;
  const legacyQuantity = state.tcgLegacyOwnedCards.some((id) => id.trim().toLowerCase() === normalizedCardId) ? 1 : 0;
  const removedLegacyQuantity = nextQuantity > 0 ? legacyQuantity : 0;
  const otherQuantity = countPhysicalTCGCards(state.tcgCollectionCards, state.tcgLegacyOwnedCards)
    - slowCurrentQuantity
    - removedLegacyQuantity;
  if (otherQuantity + nextQuantity > MAX_TCG_COLLECTION_PHYSICAL_CARDS) return state;

  const collectionCards = mode === 'set'
    ? setTCGCollectionVariantQuantity(collectionKey, cardId, variant, value, state.tcgCollectionCards)
    : adjustCollectionVariantQuantity(collectionKey, cardId, variant, value, state.tcgCollectionCards);
  if (mode === 'adjust'
    && collectionCards.length === state.tcgCollectionCards.length
    && collectionCards.every((entry, index) => entry === state.tcgCollectionCards[index])) {
    return state;
  }

  const legacyOwnedCards = nextQuantity > 0
    ? state.tcgLegacyOwnedCards.filter((id) => id.trim().toLowerCase() !== normalizedCardId)
    : state.tcgLegacyOwnedCards;
  const collectionHasCards = getTCGCollectionCardOwnerships(collectionKey, collectionCards).length > 0;
  return {
    tcgCollections: state.tcgCollections.includes(collectionKey) ? state.tcgCollections : [...state.tcgCollections, collectionKey],
    tcgActiveCollections: collectionHasCards
      ? state.tcgActiveCollections.includes(collectionKey) ? state.tcgActiveCollections : [...state.tcgActiveCollections, collectionKey]
      : state.tcgActiveCollections.filter((key) => key !== collectionKey),
    tcgCollectionCards: collectionCards,
    tcgLegacyOwnedCards: legacyOwnedCards,
    tcgOwnedCards: deriveTCGOwnedCardIds(collectionCards, legacyOwnedCards),
    tcgCollectionModelVersion: TCG_COLLECTION_MODEL_VERSION,
  };
}

export const usePrimeDexStore = create<PrimeDexStore>()(
  persist(
    (baseSet, get) => {
      type StoreUpdate = Partial<PrimeDexStore> | PrimeDexStore;
      const applyStoreUpdate = (
        update: StoreUpdate | ((state: PrimeDexStore) => StoreUpdate),
        replace: false | undefined,
        options: Pick<SyncAccessRequest, 'prompt'> = {},
      ): void => {
        const next = typeof update === 'function' ? update(get()) : update;
        // View filters and display preferences always apply locally; the
        // remaining synced keys stay gated until the remote session is ready.
        const changesSyncableData = Object.keys(next).some(
          (key) => SYNCED_KEY_SET.has(key) && !UNGATED_KEY_SET.has(key),
        );
        if (changesSyncableData && !hasSyncAccess()) {
          requestSyncAccess(options);
          return;
        }
        baseSet(next, replace);
      };
      const guardedSet = (
        update: StoreUpdate | ((state: PrimeDexStore) => StoreUpdate),
        replace?: false,
      ): void => applyStoreUpdate(update, replace);
      const set = guardedSet;
      const setWithoutSyncPrompt = (
        update: StoreUpdate | ((state: PrimeDexStore) => StoreUpdate),
        replace?: false,
      ): void => applyStoreUpdate(update, replace, { prompt: false });

      return ({
      favorites: [],
      addFavorite: (id) => set((state) => ({ favorites: [...state.favorites, id] })),
      removeFavorite: (id) => set((state) => ({ favorites: state.favorites.filter((fid) => fid !== id) })),
      isFavorite: (id) => get().favorites.includes(id),

      caughtPokemon: [],
      toggleCaught: (id) => set((state) => ({
        caughtPokemon: state.caughtPokemon.includes(id)
          ? state.caughtPokemon.filter((cid) => cid !== id)
          : [...state.caughtPokemon, id]
      })),
      isCaught: (id) => get().caughtPokemon.includes(id),
      showCaughtOnly: 'all',
      setShowCaughtOnly: (mode) => set({ showCaughtOnly: mode }),

      searchTerm: '',
      setSearchTerm: (term) => set({ searchTerm: term }),

      selectedTypes: [],
      setSelectedTypes: (types) => set({ selectedTypes: types }),
      toggleType: (type) => set((state) => ({
        selectedTypes: state.selectedTypes.includes(type)
          ? state.selectedTypes.filter((t) => t !== type)
          : [...state.selectedTypes, type]
      })),

      selectedGeneration: null,
      setSelectedGeneration: (gen) => set({ selectedGeneration: gen }),

      selectedEggGroups: [],
      setSelectedEggGroups: (groups) => set({ selectedEggGroups: groups }),
      toggleEggGroup: (group) => set((state) => ({
        selectedEggGroups: state.selectedEggGroups.includes(group)
          ? state.selectedEggGroups.filter((g) => g !== group)
          : [...state.selectedEggGroups, group]
      })),

      selectedColors: [],
      setSelectedColors: (colors) => set({ selectedColors: colors }),
      toggleColor: (color) => set((state) => ({
        selectedColors: state.selectedColors.includes(color)
          ? state.selectedColors.filter((c) => c !== color)
          : [...state.selectedColors, color]
      })),

      selectedShapes: [],
      setSelectedShapes: (shapes) => set({ selectedShapes: shapes }),
      toggleShape: (shape) => set((state) => ({
        selectedShapes: state.selectedShapes.includes(shape)
          ? state.selectedShapes.filter((s) => s !== shape)
          : [...state.selectedShapes, shape]
      })),

      isLegendary: null,
      setIsLegendary: (isLegendary) => set({ isLegendary }),

      isMythical: null,
      setIsMythical: (isMythical) => set({ isMythical }),

      minBaseStats: 0,
      setMinBaseStats: (min) => set({ minBaseStats: min }),

      minAttack: 0,
      setMinAttack: (minAttack) => set({ minAttack }),
      minDefense: 0,
      setMinDefense: (minDefense) => set({ minDefense }),
      minSpeed: 0,
      setMinSpeed: (minSpeed) => set({ minSpeed }),
      minHp: 0,
      setMinHp: (minHp) => set({ minHp }),

      heightRange: [0, 25],
      setHeightRange: (range) => set({ heightRange: range }),

      weightRange: [0, 1200],
      setWeightRange: (range) => set({ weightRange: range }),

      selectedRegion: null,
      setSelectedRegion: (region) => set({ selectedRegion: region }),

      showFavoritesOnly: false,
      setShowFavoritesOnly: (show) => set({ showFavoritesOnly: show }),

      sortBy: 'id-asc',
      setSortBy: (sort) => set({ sortBy: sort }),

      // Comparison
      compareList: [],
      addToCompare: (id) => set((state) => {
        if (state.compareList.includes(id)) return state;
        if (state.compareList.length >= 3) return state;
        return { compareList: [...state.compareList, id] };
      }),
      removeFromCompare: (id) => set((state) => ({ 
        compareList: state.compareList.filter((cid) => cid !== id) 
      })),
      isInCompare: (id) => get().compareList.includes(id),
      clearCompare: () => set({ compareList: [] }),

      tcgCompareList: [],
      addTCGCompare: (cardId) => set((state) => {
        if (state.tcgCompareList.includes(cardId)) return state;
        if (state.tcgCompareList.length >= 4) return state;
        return { tcgCompareList: [...state.tcgCompareList, cardId] };
      }),
      removeTCGCompare: (cardId) => set((state) => ({
        tcgCompareList: state.tcgCompareList.filter((id) => id !== cardId),
      })),
      isTCGCompared: (cardId) => get().tcgCompareList.includes(cardId),
      clearTCGCompare: () => set({ tcgCompareList: [] }),

      tcgOwnedCards: [],
      tcgWishlistCards: [],
      tcgActiveSets: [],
      tcgBrowseLanguage: DEFAULT_TCG_CARD_LANGUAGE,
      tcgCollections: [],
      tcgCollectionCards: [],
      tcgActiveCollections: [],
      tcgLegacyOwnedCards: [],
      tcgCollectionModelVersion: TCG_COLLECTION_MODEL_VERSION,
      tcgCustomCollections: [],
      tcgCustomCollectionCards: [],
      tcgCustomCollectionLayouts: [],
      tcgInvestments: [],
      saveTCGInvestment: (input, id, creationId) => {
        if (!hasSyncAccess()) { requestSyncAccess(); return null; }
        const lots = get().tcgInvestments;
        const previous = lots.find((entry) => entry.id === (id ?? creationId));
        if ((id && !previous) || (!previous && lots.length >= MAX_TCG_INVESTMENTS)) return null;
        const now = new Date().toISOString();
        const lot = normalizeTCGInvestment({ ...input, id: previous?.id ?? creationId ?? crypto.randomUUID(), createdAt: previous?.createdAt ?? now, updatedAt: now });
        if (!lot) return null;
        set({ tcgInvestments: previous ? lots.map((entry) => entry.id === lot.id ? lot : entry) : [...lots, lot] });
        return lot.id;
      },
      deleteTCGInvestment: (id) => {
        if (!hasSyncAccess()) { requestSyncAccess(); return false; }
        const lots = get().tcgInvestments;
        if (!lots.some((entry) => entry.id === id)) return false;
        set({ tcgInvestments: lots.filter((entry) => entry.id !== id) });
        return true;
      },
      createTCGCustomCollection: (name, description = '') => {
        if (!hasSyncAccess()) {
          requestSyncAccess();
          return '';
        }
        const now = new Date().toISOString();
        const collection = createCustomCollection(crypto.randomUUID(), name, description, now);
        if (!collection) return '';
        set((state) => ({ tcgCustomCollections: [...state.tcgCustomCollections, collection] }));
        return collection.id;
      },
      editTCGCustomCollection: (collectionId, name, description = '') => {
        if (!hasSyncAccess()) {
          requestSyncAccess();
          return false;
        }
        const collections = editCustomCollection(
          collectionId,
          { name, description },
          new Date().toISOString(),
          get().tcgCustomCollections,
        );
        if (!collections) return false;
        set({ tcgCustomCollections: collections });
        return true;
      },
      deleteTCGCustomCollection: (collectionId) => {
        if (!hasSyncAccess()) {
          requestSyncAccess();
          return false;
        }
        if (!get().tcgCustomCollections.some((collection) => collection.id === collectionId)) return false;
        set((state) => ({
          tcgCustomCollections: state.tcgCustomCollections.filter((collection) => collection.id !== collectionId),
          tcgCustomCollectionCards: state.tcgCustomCollectionCards.filter((card) => card.collectionId !== collectionId),
          tcgCustomCollectionLayouts: sortTCGCustomCollectionLayouts(
            state.tcgCustomCollectionLayouts.filter((layout) => layout.collectionId !== collectionId),
          ),
        }));
        return true;
      },
      addTCGCustomCollectionCard: (collectionId, card) => {
        if (!hasSyncAccess()) {
          requestSyncAccess();
          return false;
        }
        const state = get();
        const layoutCollectionId = collectionId.toLowerCase();
        const hasExplicitLayout = state.tcgCustomCollectionLayouts.some((layout) => layout.collectionId === layoutCollectionId);
        const cards = addCustomCollectionCard(state.tcgCustomCollections, state.tcgCustomCollectionCards, {
          ...card,
          collectionId,
          addedAt: new Date().toISOString(),
        });
        if (cards.length === state.tcgCustomCollectionCards.length) return false;
        const existingCardRefs = hasExplicitLayout ? new Set(state.tcgCustomCollectionCards) : null;
        const addedCard = existingCardRefs ? cards.find((entry) => !existingCardRefs.has(entry)) : undefined;
        const nextLayouts = addedCard
          ? sortTCGCustomCollectionLayouts(state.tcgCustomCollectionLayouts.map((layout) => layout.collectionId === layoutCollectionId
            ? { ...layout, cardOrder: compressTCGCustomCollectionLayoutCardRefs([
              ...layout.cardOrder,
              { cardId: addedCard.cardId, language: addedCard.language, copyIndex: 0, ...(addedCard.quantity && addedCard.quantity > 1 ? { copyCount: addedCard.quantity } : {}) },
            ]) }
            : layout))
          : state.tcgCustomCollectionLayouts;
        if (addedCard && !isTCGCustomCollectionLayoutWithinSyncBudget(nextLayouts)) return false;
        set({
          tcgCustomCollectionCards: cards,
          ...(addedCard ? { tcgCustomCollectionLayouts: nextLayouts } : {}),
        });
        return true;
      },
      addTCGCustomCollectionCards: (collectionId, cardsToAdd) => {
        if (!hasSyncAccess()) {
          requestSyncAccess();
          return 0;
        }
        if (cardsToAdd.length === 0) return 0;
        const state = get();
        const addedAt = new Date().toISOString();
        const layoutCollectionId = collectionId.toLowerCase();
        const hasExplicitLayout = state.tcgCustomCollectionLayouts.some((layout) => layout.collectionId === layoutCollectionId);
        let cards = state.tcgCustomCollectionCards;
        let addedCount = 0;
        const addedMembers: TCGCustomCollectionLayoutCardRef[] = [];
        for (const card of cardsToAdd) {
          const next = addCustomCollectionCard(state.tcgCustomCollections, cards, {
            ...card,
            collectionId,
            addedAt,
          });
          if (next.length > cards.length) {
            if (hasExplicitLayout) {
              const existingCardRefs = new Set(cards);
              const addedCard = next.find((entry) => !existingCardRefs.has(entry));
              if (addedCard) addedMembers.push({
                cardId: addedCard.cardId,
                language: addedCard.language,
                copyIndex: 0,
                ...(addedCard.quantity && addedCard.quantity > 1 ? { copyCount: addedCard.quantity } : {}),
              });
            }
            cards = next;
            addedCount += 1;
          }
        }
        if (addedCount > 0) {
          const nextLayouts = hasExplicitLayout
            ? sortTCGCustomCollectionLayouts(state.tcgCustomCollectionLayouts.map((layout) => layout.collectionId === layoutCollectionId
              ? {
                ...layout,
                cardOrder: compressTCGCustomCollectionLayoutCardRefs([
                  ...layout.cardOrder,
                  ...addedMembers,
                ]),
              }
              : layout))
            : state.tcgCustomCollectionLayouts;
          if (hasExplicitLayout && !isTCGCustomCollectionLayoutWithinSyncBudget(nextLayouts)) return 0;
          set({
            tcgCustomCollectionCards: cards,
            ...(hasExplicitLayout ? { tcgCustomCollectionLayouts: nextLayouts } : {}),
          });
        }
        return addedCount;
      },
      setTCGCustomCollectionCardQuantity: (collectionId, cardId, language, quantity) => {
        if (!hasSyncAccess()) {
          requestSyncAccess();
          return false;
        }
        if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > 9_999) return false;
        const state = get();
        const cards = state.tcgCustomCollectionCards;
        const current = cards.find((entry) => entry.collectionId === collectionId && entry.cardId === cardId && entry.language === language);
        if (!current) return false;
        const nextCards = cards.map((entry) => entry === current ? { ...entry, quantity } : entry);
        const hasExplicitLayout = state.tcgCustomCollectionLayouts.some((layout) => layout.collectionId === collectionId);
        const normalizedLayouts = hasExplicitLayout
          ? normalizeTCGCustomCollectionLayouts(
            state.tcgCustomCollectionLayouts,
            state.tcgCustomCollections.map((collection) => collection.id),
            nextCards,
          )
          : null;
        if (hasExplicitLayout && !normalizedLayouts) return false;
        const nextLayouts = normalizedLayouts ? sortTCGCustomCollectionLayouts(normalizedLayouts) : state.tcgCustomCollectionLayouts;
        if (normalizedLayouts && !isTCGCustomCollectionLayoutWithinSyncBudget(nextLayouts)) return false;
        set({
          tcgCustomCollectionCards: nextCards,
          ...(normalizedLayouts ? { tcgCustomCollectionLayouts: nextLayouts } : {}),
        });
        return true;
      },
      removeTCGCustomCollectionCard: (collectionId, cardId, language) => {
        if (!hasSyncAccess()) {
          requestSyncAccess();
          return false;
        }
        const state = get();
        const cards = removeCustomCollectionCard(collectionId, cardId, language, state.tcgCustomCollectionCards);
        if (cards.length === state.tcgCustomCollectionCards.length) return false;
        set({
          tcgCustomCollectionCards: cards,
          tcgCustomCollectionLayouts: sortTCGCustomCollectionLayouts(state.tcgCustomCollectionLayouts.map((layout) => layout.collectionId === collectionId
            ? { ...layout, cardOrder: layout.cardOrder.filter((entry) => entry.cardId !== cardId || entry.language !== language) }
            : layout)),
        });
        return true;
      },
      setTCGCustomCollectionGridPreset: (collectionId, gridPreset) => {
        if (!hasSyncAccess()) {
          requestSyncAccess();
          return false;
        }
        const state = get();
        const normalizedCollectionId = collectionId.toLowerCase();
        if (!state.tcgCustomCollections.some((collection) => collection.id === normalizedCollectionId)) return false;
        const currentLayout = getTCGCustomCollectionLayout(normalizedCollectionId, state.tcgCustomCollectionLayouts, state.tcgCustomCollectionCards);
        const layouts = normalizeTCGCustomCollectionLayouts(
          [{ ...currentLayout, collectionId: normalizedCollectionId, gridPreset }],
          state.tcgCustomCollections.map((collection) => collection.id),
          state.tcgCustomCollectionCards,
        );
        if (!layouts) return false;
        const nextLayouts = sortTCGCustomCollectionLayouts([
          ...state.tcgCustomCollectionLayouts.filter((layout) => layout.collectionId !== normalizedCollectionId),
          layouts[0],
        ]);
        if (!isTCGCustomCollectionLayoutWithinSyncBudget(nextLayouts)) return false;
        set({
          tcgCustomCollectionLayouts: nextLayouts,
        });
        return true;
      },
      reorderTCGCustomCollectionCards: (collectionId, cardOrder) => {
        if (!hasSyncAccess()) {
          requestSyncAccess();
          return false;
        }
        const state = get();
        const normalizedCollectionId = collectionId.toLowerCase();
        if (!Array.isArray(cardOrder) || !state.tcgCustomCollections.some((collection) => collection.id === normalizedCollectionId)) return false;
        const currentLayout = getTCGCustomCollectionLayout(normalizedCollectionId, state.tcgCustomCollectionLayouts, state.tcgCustomCollectionCards);
        const layouts = normalizeTCGCustomCollectionLayouts(
          [{ ...currentLayout, collectionId: normalizedCollectionId, cardOrder: [...cardOrder] }],
          state.tcgCustomCollections.map((collection) => collection.id),
          state.tcgCustomCollectionCards,
        );
        const normalizedLayout = layouts?.[0];
        if (!normalizedLayout) return false;
        const canonicalOrder = compressTCGCustomCollectionLayoutCardRefs(cardOrder);
        if (canonicalOrder.length !== normalizedLayout.cardOrder.length
          || !canonicalOrder.every((card, index) => card && typeof card === 'object'
            && card.cardId === normalizedLayout.cardOrder[index]?.cardId
            && card.language === normalizedLayout.cardOrder[index]?.language
            && (card.copyIndex ?? 0) === (normalizedLayout.cardOrder[index]?.copyIndex ?? 0)
            && (card.copyCount ?? 1) === (normalizedLayout.cardOrder[index]?.copyCount ?? 1))) return false;
        const nextLayouts = sortTCGCustomCollectionLayouts([
          ...state.tcgCustomCollectionLayouts.filter((layout) => layout.collectionId !== normalizedCollectionId),
          normalizedLayout,
        ]);
        if (!isTCGCustomCollectionLayoutWithinSyncBudget(nextLayouts)) return false;
        set({
          tcgCustomCollectionLayouts: nextLayouts,
        });
        return true;
      },
      setTCGBrowseLanguage: (language) => {
        const normalized = normalizeTCGCardLanguage(language);
        // Browsing language is a display preference and must stay usable on
        // public catalogue screens before authentication/sync is available.
        // The sync bridge observes the updated state and persists it when it
        // can access the account.
        if (normalized) {
          baseSet({ tcgBrowseLanguage: normalized });
          persistTCGBrowseLanguageCookie(normalized);
        }
      },
      createTCGCollection: (setId, language = get().tcgBrowseLanguage) => {
        const collection = createTCGCollection(setId, language);
        if (!collection) return '';
        set((state) => ({
          tcgCollections: state.tcgCollections.includes(collection.key)
            ? state.tcgCollections
            : [...state.tcgCollections, collection.key],
          tcgCollectionModelVersion: TCG_COLLECTION_MODEL_VERSION,
        }));
        return collection.key;
      },
      addTCGCollectionCard: (collectionKey, cardId) => {
        // Keep the historical API as an idempotent unspecified ×1 write, but
        // route it through the quantity action so the global physical cap and
        // legacy-to-collection migration stay atomic.
        get().setTCGCollectionVariantQuantity(collectionKey, cardId, 'unspecified', 1);
      },
      mergeTCGDemoCollectionCards: (collectionKey, cardIds) => {
        let mergedCardIds: string[] | null = null;
        set((state) => {
          const collection = decodeTCGCollectionKey(collectionKey);
          if (!collection || !Array.isArray(cardIds)) return state;

          const normalizedCardIds: string[] = [];
          const seenCardIds = new Set<string>();
          for (const cardId of cardIds) {
            const token = encodeTCGCollectionCardKey(collection.key, cardId, 'unspecified', 1);
            const ownership = token ? decodeTCGCollectionCardKey(token) : null;
            if (!ownership || !ownership.cardId.startsWith(`${collection.setId}-`)) return state;
            if (!seenCardIds.has(ownership.cardId)) {
              seenCardIds.add(ownership.cardId);
              normalizedCardIds.push(ownership.cardId);
            }
          }
          if (normalizedCardIds.length === 0) {
            mergedCardIds = [];
            return state;
          }

          const existingCardIds = new Set(
            getTCGCollectionCardOwnerships(collection.key, state.tcgCollectionCards)
              .map((ownership) => ownership.cardId),
          );
          const cardsToAdd = normalizedCardIds.filter((cardId) => !existingCardIds.has(cardId));
          if (cardsToAdd.length === 0) {
            mergedCardIds = [];
            return state;
          }
          const normalizeLegacyCardId = (cardId: string): string => cardId.normalize('NFKC').trim().toLowerCase();
          const legacyCardIds = new Set(state.tcgLegacyOwnedCards.map(normalizeLegacyCardId));
          const legacyCardsToMove = new Set(cardsToAdd.filter((cardId) => legacyCardIds.has(cardId)));
          const newPhysicalCopies = cardsToAdd.length - legacyCardsToMove.size;
          if (countPhysicalTCGCards(state.tcgCollectionCards, state.tcgLegacyOwnedCards)
            + newPhysicalCopies > MAX_TCG_COLLECTION_PHYSICAL_CARDS) return state;

          let collectionCards = state.tcgCollectionCards;
          for (const cardId of cardsToAdd) {
            const currentQuantity = getTCGCollectionCardQuantity(collection.key, cardId, 'unspecified', collectionCards);
            collectionCards = setTCGCollectionVariantQuantity(
              collection.key,
              cardId,
              'unspecified',
              currentQuantity + 1,
              collectionCards,
            );
          }
          const legacyOwnedCards = legacyCardsToMove.size > 0
            ? state.tcgLegacyOwnedCards.filter((cardId) => !legacyCardsToMove.has(normalizeLegacyCardId(cardId)))
            : state.tcgLegacyOwnedCards;
          const collectionHasCards = getTCGCollectionCardOwnerships(collection.key, collectionCards).length > 0;
          mergedCardIds = cardsToAdd;

          return {
            tcgCollections: state.tcgCollections.includes(collection.key)
              ? state.tcgCollections
              : [...state.tcgCollections, collection.key],
            tcgActiveCollections: collectionHasCards
              ? state.tcgActiveCollections.includes(collection.key)
                ? state.tcgActiveCollections
                : [...state.tcgActiveCollections, collection.key]
              : state.tcgActiveCollections.filter((key) => key !== collection.key),
            tcgCollectionCards: collectionCards,
            tcgLegacyOwnedCards: legacyOwnedCards,
            tcgOwnedCards: deriveTCGOwnedCardIds(collectionCards, legacyOwnedCards),
            tcgCollectionModelVersion: TCG_COLLECTION_MODEL_VERSION,
          };
        });
        return mergedCardIds;
      },
      removeTCGCollectionCard: (collectionKey, cardId) => set((state) => {
        const collectionCards = removeTCGCollectionCard(collectionKey, cardId, state.tcgCollectionCards);
        return {
          tcgCollectionCards: collectionCards,
          tcgActiveCollections: getTCGCollectionCardOwnerships(collectionKey, collectionCards).length > 0
            ? state.tcgActiveCollections
            : state.tcgActiveCollections.filter((key) => key !== collectionKey),
          tcgOwnedCards: deriveTCGOwnedCardIds(collectionCards, state.tcgLegacyOwnedCards),
          tcgCollectionModelVersion: TCG_COLLECTION_MODEL_VERSION,
        };
      }),
      transferTCGCollectionCards: (sourceCollectionKey, targetCollectionKey) => {
        const current = get();
        const collectionCards = transferCollectionCards(
          sourceCollectionKey,
          targetCollectionKey,
          current.tcgCollectionCards,
        );
        if (!collectionCards) return false;
        if (sourceCollectionKey === targetCollectionKey) return true;
        set((state) => {
          const targetHasCards = getTCGCollectionCardOwnerships(targetCollectionKey, collectionCards).length > 0;
          const activeCollections = state.tcgActiveCollections.filter((key) => key !== sourceCollectionKey);
          if (targetHasCards && !activeCollections.includes(targetCollectionKey)) activeCollections.push(targetCollectionKey);
          return {
            tcgCollections: state.tcgCollections.includes(targetCollectionKey)
              ? state.tcgCollections
              : [...state.tcgCollections, targetCollectionKey],
            tcgActiveCollections: activeCollections,
            tcgCollectionCards: collectionCards,
            tcgOwnedCards: deriveTCGOwnedCardIds(collectionCards, state.tcgLegacyOwnedCards),
            tcgCollectionModelVersion: TCG_COLLECTION_MODEL_VERSION,
          };
        });
        return true;
      },
      setTCGCollectionVariantQuantity: (collectionKey, cardId, variant, quantity) => set((state) => (
        updateTCGCollectionVariantQuantity(state, collectionKey, cardId, variant, 'set', quantity)
      )),
      addTCGCollectionVariantQuantities: (collectionKey, additions) => {
        if (!isValidTCGCollectionKey(collectionKey) || !Array.isArray(additions) || additions.length === 0) return false;
        const state = get();
        const seen = new Set<string>();
        let requestedCopies = 0;
        for (const addition of additions) {
          if (!addition || (addition.variant !== 'normal' && addition.variant !== 'reverse' && addition.variant !== 'holo')
            || !Number.isInteger(addition.quantity) || addition.quantity <= 0
            || !getTCGCollectionCardIdentity(collectionKey, addition.cardId, addition.variant)) return false;
          const identity = `${addition.cardId.trim().toLowerCase()}\u001f${addition.variant}`;
          if (seen.has(identity)) return false;
          seen.add(identity);
          const existingQuantity = getTCGCollectionCardQuantity(collectionKey, addition.cardId, addition.variant, state.tcgCollectionCards);
          if (existingQuantity + addition.quantity > MAX_TCG_COLLECTION_PHYSICAL_CARDS) return false;
          requestedCopies += addition.quantity;
        }
        if (countPhysicalTCGCards(state.tcgCollectionCards, state.tcgLegacyOwnedCards) + requestedCopies > MAX_TCG_COLLECTION_PHYSICAL_CARDS) return false;

        let collectionCards = state.tcgCollectionCards;
        for (const addition of additions) {
          const currentQuantity = getTCGCollectionCardQuantity(collectionKey, addition.cardId, addition.variant, collectionCards);
          collectionCards = setTCGCollectionVariantQuantity(
            collectionKey,
            addition.cardId,
            addition.variant,
            currentQuantity + addition.quantity,
            collectionCards,
          );
        }
        const collectionHasCards = getTCGCollectionCardOwnerships(collectionKey, collectionCards).length > 0;
        set({
          tcgCollections: state.tcgCollections.includes(collectionKey) ? state.tcgCollections : [...state.tcgCollections, collectionKey],
          tcgActiveCollections: collectionHasCards
            ? state.tcgActiveCollections.includes(collectionKey) ? state.tcgActiveCollections : [...state.tcgActiveCollections, collectionKey]
            : state.tcgActiveCollections.filter((key) => key !== collectionKey),
          tcgCollectionCards: collectionCards,
          // Preserve legacy copies. Bulk adds are additional copies and do not
          // silently attribute an older language-less ownership to this set.
          tcgLegacyOwnedCards: state.tcgLegacyOwnedCards,
          tcgOwnedCards: deriveTCGOwnedCardIds(collectionCards, state.tcgLegacyOwnedCards),
          tcgCollectionModelVersion: TCG_COLLECTION_MODEL_VERSION,
        });
        const saved = get().tcgCollectionCards;
        return additions.every((addition) => (
          getTCGCollectionCardQuantity(collectionKey, addition.cardId, addition.variant, saved)
          === getTCGCollectionCardQuantity(collectionKey, addition.cardId, addition.variant, state.tcgCollectionCards) + addition.quantity
        ));
      },
      restoreTCGCollectionVariantQuantities: (collectionKey, changes, collectionWasRegistered) => {
        if (!isValidTCGCollectionKey(collectionKey) || !Array.isArray(changes) || changes.length === 0) return false;
        const state = get();
        const seen = new Set<string>();
        for (const change of changes) {
          if (!change || (change.variant !== 'normal' && change.variant !== 'reverse' && change.variant !== 'holo')
            || !Number.isInteger(change.expectedQuantity) || !Number.isInteger(change.previousQuantity)
            || change.previousQuantity < 0 || change.previousQuantity > change.expectedQuantity
            || !getTCGCollectionCardIdentity(collectionKey, change.cardId, change.variant)) return false;
          const identity = `${change.cardId.trim().toLowerCase()}\u001f${change.variant}`;
          if (seen.has(identity)) return false;
          seen.add(identity);
          if (getTCGCollectionCardQuantity(collectionKey, change.cardId, change.variant, state.tcgCollectionCards) !== change.expectedQuantity) return false;
        }

        let collectionCards = state.tcgCollectionCards;
        for (const change of changes) {
          collectionCards = setTCGCollectionVariantQuantity(
            collectionKey,
            change.cardId,
            change.variant,
            change.previousQuantity,
            collectionCards,
          );
        }
        const collectionHasCards = getTCGCollectionCardOwnerships(collectionKey, collectionCards).length > 0;
        set({
          tcgCollections: collectionHasCards || collectionWasRegistered
            ? state.tcgCollections.includes(collectionKey) ? state.tcgCollections : [...state.tcgCollections, collectionKey]
            : state.tcgCollections.filter((key) => key !== collectionKey),
          tcgActiveCollections: collectionHasCards
            ? state.tcgActiveCollections.includes(collectionKey) ? state.tcgActiveCollections : [...state.tcgActiveCollections, collectionKey]
            : state.tcgActiveCollections.filter((key) => key !== collectionKey),
          tcgCollectionCards: collectionCards,
          tcgOwnedCards: deriveTCGOwnedCardIds(collectionCards, state.tcgLegacyOwnedCards),
          tcgCollectionModelVersion: TCG_COLLECTION_MODEL_VERSION,
        });
        const saved = get().tcgCollectionCards;
        return changes.every((change) => (
          getTCGCollectionCardQuantity(collectionKey, change.cardId, change.variant, saved) === change.previousQuantity
        ));
      },
      adjustTCGCollectionVariantQuantity: (collectionKey, cardId, variant, delta) => set((state) => (
        updateTCGCollectionVariantQuantity(state, collectionKey, cardId, variant, 'adjust', delta)
      )),
      qualifyTCGCollectionCardVariant: (collectionKey, cardId, variant) => set((state) => {
        if (!isValidTCGCollectionKey(collectionKey) || typeof cardId !== 'string') return state;
        const unspecifiedQuantity = getTCGCollectionCardQuantity(collectionKey, cardId, 'unspecified', state.tcgCollectionCards);
        if (unspecifiedQuantity <= 0) return state;
        const collectionCards = qualifyTCGCollectionCardVariant(collectionKey, cardId, variant, state.tcgCollectionCards);
        if (collectionCards === state.tcgCollectionCards || collectionCards.length === state.tcgCollectionCards.length && collectionCards.every((entry, index) => entry === state.tcgCollectionCards[index])) return state;
        return {
          tcgCollectionCards: collectionCards,
          tcgOwnedCards: deriveTCGOwnedCardIds(collectionCards, state.tcgLegacyOwnedCards),
          tcgCollectionModelVersion: TCG_COLLECTION_MODEL_VERSION,
        };
      }),
      toggleTCGCollectionCard: (collectionKey, cardId) => {
        if (get().isTCGCollectionCardOwned(collectionKey, cardId)) get().removeTCGCollectionCard(collectionKey, cardId);
        else get().addTCGCollectionCard(collectionKey, cardId);
      },
      isTCGCollectionCardOwned: (collectionKey, cardId) => isTCGCollectionCardOwned(collectionKey, cardId, get().tcgCollectionCards),
      toggleTCGActiveCollection: (collectionKey) => set((state) => {
        if (!isValidTCGCollectionKey(collectionKey) || !state.tcgCollections.includes(collectionKey)) return state;
        return {
          tcgActiveCollections: state.tcgActiveCollections.includes(collectionKey)
            ? state.tcgActiveCollections.filter((key) => key !== collectionKey)
            : [...state.tcgActiveCollections, collectionKey],
        };
      }),
      isTCGActiveCollection: (collectionKey) => get().tcgActiveCollections.includes(collectionKey),
      assignLegacyTCGSetLanguage: (setId, language) => {
        const collection = createTCGCollection(setId, language);
        if (!collection) return '';
        set((state) => {
          const next = assignLegacyTCGSetToCollection(
            setId,
            language,
            state.tcgLegacyOwnedCards,
            state.tcgCollectionCards,
          );
          if (!next.collection) return state;
          return {
            tcgCollections: state.tcgCollections.includes(collection.key)
              ? state.tcgCollections
              : [...state.tcgCollections, collection.key],
            tcgActiveCollections: state.tcgActiveCollections.includes(collection.key)
              ? state.tcgActiveCollections
              : [...state.tcgActiveCollections, collection.key],
            tcgCollectionCards: next.tcgCollectionCards,
            tcgOwnedCards: deriveTCGOwnedCardIds(next.tcgCollectionCards, next.tcgLegacyOwnedCards),
            tcgLegacyOwnedCards: next.tcgLegacyOwnedCards,
            tcgCollectionModelVersion: TCG_COLLECTION_MODEL_VERSION,
          };
        });
        return collection.key;
      },
      getTCGPhysicalCardCount: () => countPhysicalTCGCards(get().tcgCollectionCards, get().tcgLegacyOwnedCards),
      toggleTCGOwned: (cardId, collectionKey) => {
        if (collectionKey) {
          get().toggleTCGCollectionCard(collectionKey, cardId);
          return;
        }
        set((state) => {
          const normalizedCardId = cardId.trim().toLowerCase();
          const legacyOwned = state.tcgLegacyOwnedCards.some((id) => id.toLowerCase() === normalizedCardId);
          const nextLegacy = legacyOwned
            ? state.tcgLegacyOwnedCards.filter((id) => id.toLowerCase() !== normalizedCardId)
            : [...state.tcgLegacyOwnedCards, cardId];
          if (!legacyOwned && countPhysicalTCGCards(state.tcgCollectionCards, nextLegacy) > MAX_TCG_COLLECTION_PHYSICAL_CARDS) return state;
          return {
            tcgLegacyOwnedCards: nextLegacy,
            tcgOwnedCards: deriveTCGOwnedCardIds(state.tcgCollectionCards, nextLegacy),
            tcgCollectionModelVersion: TCG_COLLECTION_MODEL_VERSION,
          };
        });
      },
      toggleTCGWishlist: (cardId) => set((state) => ({
        tcgWishlistCards: state.tcgWishlistCards.includes(cardId)
          ? state.tcgWishlistCards.filter((id) => id !== cardId)
          : [...state.tcgWishlistCards, cardId],
      })),
      toggleTCGActiveSet: (setId) => set((state) => ({
        tcgActiveSets: state.tcgActiveSets.includes(setId)
          ? state.tcgActiveSets.filter((id) => id !== setId)
          : [...state.tcgActiveSets, setId],
      })),
      isTCGOwned: (cardId) => get().tcgOwnedCards.includes(cardId),
      isTCGWishlist: (cardId) => get().tcgWishlistCards.includes(cardId),
      isTCGActiveSet: (setId) => get().tcgActiveSets.includes(setId),

      tcgSavedSearches: [],
      saveTCGSearch: (search) => set((state) => ({
        tcgSavedSearches: [search, ...state.tcgSavedSearches.filter((item) => item.id !== search.id)].slice(0, 20),
      })),
      removeTCGSavedSearch: (id) => set((state) => ({
        tcgSavedSearches: state.tcgSavedSearches.filter((search) => search.id !== id),
      })),
      clearTCGSavedSearches: () => set({ tcgSavedSearches: [] }),

      tcgCardNotes: [],
      upsertTCGCardNote: (entry) => set((state) => ({
        tcgCardNotes: [entry, ...state.tcgCardNotes.filter((note) => note.cardId !== entry.cardId)],
      })),
      removeTCGCardNote: (cardId) => set((state) => ({
        tcgCardNotes: state.tcgCardNotes.filter((note) => note.cardId !== cardId),
      })),

      tcgDecks: [],
      createTCGDeck: (name) => {
        if (!hasSyncAccess()) {
          requestSyncAccess();
          return '';
        }
        const id = `deck-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        set((state) => ({
          tcgDecks: [
            ...state.tcgDecks,
            { id, name, cards: [], createdAt: new Date().toISOString() },
          ],
        }));
        return id;
      },
      deleteTCGDeck: (deckId) => set((state) => ({
        tcgDecks: state.tcgDecks.filter((deck) => deck.id !== deckId),
      })),
      renameTCGDeck: (deckId, name) => set((state) => ({
        tcgDecks: state.tcgDecks.map((deck) => (deck.id === deckId ? { ...deck, name } : deck)),
      })),
      addCardToTCGDeck: (deckId, cardId, isEnergy) => set((state) => ({
        tcgDecks: state.tcgDecks.map((deck) => {
          if (deck.id !== deckId) return deck;
          const totalCount = deck.cards.reduce((sum, c) => sum + c.quantity, 0);
          if (totalCount >= 60) return deck;
          const existing = deck.cards.find((c) => c.cardId === cardId);
          if (existing) {
            if (!isEnergy && existing.quantity >= 4) return deck;
            return {
              ...deck,
              cards: deck.cards.map((c) => (c.cardId === cardId ? { ...c, quantity: c.quantity + 1 } : c)),
            };
          }
          return { ...deck, cards: [...deck.cards, { cardId, quantity: 1 }] };
        }),
      })),
      removeCardFromTCGDeck: (deckId, cardId) => set((state) => ({
        tcgDecks: state.tcgDecks.map((deck) => {
          if (deck.id !== deckId) return deck;
          const existing = deck.cards.find((c) => c.cardId === cardId);
          if (!existing) return deck;
          if (existing.quantity <= 1) {
            return { ...deck, cards: deck.cards.filter((c) => c.cardId !== cardId) };
          }
          return {
            ...deck,
            cards: deck.cards.map((c) => (c.cardId === cardId ? { ...c, quantity: c.quantity - 1 } : c)),
          };
        }),
      })),

      nuzlockeRuns: [],
      createNuzlockeRun: (name, game) => {
        if (!hasSyncAccess()) {
          requestSyncAccess();
          return '';
        }
        const id = `nuzlocke-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        set((state) => ({
          nuzlockeRuns: [
            ...state.nuzlockeRuns,
            { id, name, game, encounters: [], createdAt: new Date().toISOString() },
          ],
        }));
        return id;
      },
      deleteNuzlockeRun: (runId) => set((state) => ({
        nuzlockeRuns: state.nuzlockeRuns.filter((run) => run.id !== runId),
      })),
      addNuzlockeEncounter: (runId, encounter) => set((state) => ({
        nuzlockeRuns: state.nuzlockeRuns.map((run) => {
          if (run.id !== runId) return run;
          const id = `encounter-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          return {
            ...run,
            encounters: [
              ...run.encounters,
              { ...encounter, id, caughtAt: new Date().toISOString() },
            ],
          };
        }),
      })),
      updateNuzlockeEncounterStatus: (runId, encounterId, status) => set((state) => ({
        nuzlockeRuns: state.nuzlockeRuns.map((run) => {
          if (run.id !== runId) return run;
          return {
            ...run,
            encounters: run.encounters.map((enc) => (enc.id === encounterId ? { ...enc, status } : enc)),
          };
        }),
      })),
      removeNuzlockeEncounter: (runId, encounterId) => set((state) => ({
        nuzlockeRuns: state.nuzlockeRuns.map((run) => {
          if (run.id !== runId) return run;
          return { ...run, encounters: run.encounters.filter((enc) => enc.id !== encounterId) };
        }),
      })),

      // Team
      team: [],
      addToTeam: (id) => set((state) => {
        if (state.team.includes(id)) return state;
        if (state.team.length >= 6) return state;
        return { team: [...state.team, id] };
      }),
      removeFromTeam: (id) => set((state) => ({ 
        team: state.team.filter((tid) => tid !== id) 
      })),
      isInTeam: (id) => get().team.includes(id),
      clearTeam: () => set({ team: [] }),

      // History
      history: [],
      addToHistory: (pokemon) => setWithoutSyncPrompt((state) => {
        const filtered = state.history.filter(p => p.id !== pokemon.id);
        return { history: [pokemon, ...filtered].slice(0, 10) };
      }),
      clearHistory: () => set({ history: [] }),

      // Viewed types (for type explorer badge)
      viewedTypes: [],
      addViewedType: (type) => set((state) => ({
        viewedTypes: state.viewedTypes.includes(type) ? state.viewedTypes : [...state.viewedTypes, type],
      })),

      badges: [],
      addBadge: (badgeId) => set((state) => ({
        badges: state.badges.includes(badgeId) ? state.badges : [...state.badges, badgeId]
      })),
      hasBadge: (badgeId) => get().badges.includes(badgeId),

      weeklyQuestClaimedWeek: null,
      claimWeeklyQuest: () => {
        const now = new Date();
        const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
        const dayNum = d.getUTCDay() || 7;
        d.setUTCDate(d.getUTCDate() + 4 - dayNum);
        const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
        const weekNum = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
        set({ weeklyQuestClaimedWeek: weekNum });
      },
      hasClaimedWeeklyQuest: (weekNumber) => get().weeklyQuestClaimedWeek === weekNumber,

      resetFilters: () => set({
        searchTerm: '',
        selectedTypes: [],
        selectedGeneration: null,
        selectedEggGroups: [],
        selectedColors: [],
        selectedShapes: [],
        isLegendary: null,
        isMythical: null,
        minBaseStats: 0,
        minAttack: 0,
        minDefense: 0,
        minSpeed: 0,
        minHp: 0,
        heightRange: [0, 25],
        weightRange: [0, 1200],
        selectedRegion: null,
        showFavoritesOnly: false,
        showCaughtOnly: 'all',
        sortBy: 'id-asc',
      }),

      // Dashboard / Activity tracking
      quizHistory: [],
      addQuizSession: (session) => set((state) => ({
        quizHistory: [session, ...state.quizHistory].slice(0, 100),
        currentStreak: session.streak,
        bestStreak: Math.max(state.bestStreak, session.streak),
        totalQuizCorrect: state.totalQuizCorrect + session.correctAnswers,
      })),
      currentStreak: 0,
      bestStreak: 0,
      totalQuizCorrect: 0,
      visitCount: 0,
      lastVisitDate: null,
      incrementVisit: () => set((state) => ({
        visitCount: state.visitCount + 1,
        lastVisitDate: new Date().toISOString(),
      })),
      viewCount: {},
      incrementViewCount: (id) => set((state) => {
        const next = { ...state.viewCount, [id]: (state.viewCount[id] || 0) + 1 };
        const entries = Object.entries(next);
        if (entries.length > 500) {
          const capped = Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, 500));
          return { viewCount: capped };
        }
        return { viewCount: next };
      }),
      recentActions: [],
      addAction: (action) => set((state) => ({
        recentActions: [action, ...state.recentActions].slice(0, 50),
      })),

      // Quiz
      quizHighScores: {
        classic: 0,
        silhouette: 0,
        stats: 0,
        timeAttack: 0,
      },
      updateQuizHighScore: (mode, score) => set((state) => ({
        quizHighScores: {
          ...state.quizHighScores,
          [mode]: Math.max(state.quizHighScores[mode as keyof typeof state.quizHighScores] || 0, score)
        }
      })),

      isSettingsOpen: false,
      toggleSettings: () => set((state) => ({ isSettingsOpen: !state.isSettingsOpen })),
      soundEnabled: true,
      toggleSound: () => set((state) => ({ soundEnabled: !state.soundEnabled })),
      tcgDisplayCurrency: DEFAULT_TCG_DISPLAY_CURRENCY,
      setTCGDisplayCurrency: (currency) => {
        baseSet({ tcgDisplayCurrency: normalizeTCGDisplayCurrency(currency) });
      },
      animatedSprites: false,
      toggleAnimatedSprites: () => set((state) => ({ animatedSprites: !state.animatedSprites })),

      theme: 'system',
      setTheme: (theme) => {
        persistThemePreference(theme);
        applyThemeToDocument(theme);
        set({ theme });
      },

      language: 'auto',
      setLanguage: (lang) => set({ language: lang }),
      getLanguageId: () => {
        return getResolvedLanguageId(get().language, get().systemLanguage);
      },
      systemLanguage: typeof window !== 'undefined' ? (navigator.language.split('-')[0] || 'en') : 'en',
      setSystemLanguage: (lang) => set({ systemLanguage: lang }),

      _hasHydrated: false,
      setHasHydrated: (state) => set({ _hasHydrated: state }),
      });
    },
    {
      // Keep historical primedex-storage snapshots untouched. This new
      // namespace stores only local display preferences. Synchronizable user
      // collections remain remote-owned, while theme is also persisted here
      // so it works before authentication and during remote outages.
      name: ONLINE_STATE_STORAGE_KEY,
      storage: createJSONStorage(() => storage),
      version: 3,
      migrate: (persisted) => {
        const stored = persisted as { language?: unknown; theme?: unknown; tcgBrowseLanguage?: unknown; tcgDisplayCurrency?: unknown; soundEnabled?: unknown; animatedSprites?: unknown } | null;
        // Rewrite the old online-session envelope so retired generation-theme
        // preferences disappear without touching the legacy collection store.
        const restoredTcgLanguage = normalizeTCGCardLanguage(stored?.tcgBrowseLanguage);
        const restoredTcgCurrency = normalizeTCGDisplayCurrency(stored?.tcgDisplayCurrency);
        return {
          ...(typeof stored?.language === 'string' && isSupportedLanguage(stored.language)
            ? { language: stored.language }
            : {}),
          ...(isTheme(stored?.theme) ? { theme: stored.theme } : {}),
          ...(restoredTcgLanguage
            ? { tcgBrowseLanguage: restoredTcgLanguage }
            : {}),
          tcgDisplayCurrency: restoredTcgCurrency,
          ...(typeof stored?.soundEnabled === 'boolean' ? { soundEnabled: stored.soundEnabled } : {}),
          ...(typeof stored?.animatedSprites === 'boolean' ? { animatedSprites: stored.animatedSprites } : {}),
        };
      },
      onRehydrateStorage: () => (state) => {
        if (state) {
          state.setHasHydrated(true);
        } else {
          // Corrupt persistence should degrade to an empty, usable session.
          usePrimeDexStore.setState({ _hasHydrated: true });
        }
      },
      partialize: (state) => ({
        language: state.language,
        theme: state.theme,
        soundEnabled: state.soundEnabled,
        animatedSprites: state.animatedSprites,
        tcgBrowseLanguage: state.tcgBrowseLanguage,
        tcgDisplayCurrency: state.tcgDisplayCurrency,
      }),
      // Ignore any other legacy fields an old snapshot may still carry.
      merge: (persisted, currentState) => {
        const stored = persisted as { language?: unknown; theme?: unknown; tcgBrowseLanguage?: unknown; tcgDisplayCurrency?: unknown; soundEnabled?: unknown; animatedSprites?: unknown } | null;
        const restoredTcgLanguage = normalizeTCGCardLanguage(stored?.tcgBrowseLanguage);
        const restoredTcgCurrency = normalizeTCGDisplayCurrency(stored?.tcgDisplayCurrency);
        return {
          ...currentState,
          ...(typeof stored?.language === 'string' && isSupportedLanguage(stored.language)
            ? { language: stored.language }
            : {}),
          ...(isTheme(stored?.theme) ? { theme: stored.theme } : {}),
          ...(restoredTcgLanguage
            ? { tcgBrowseLanguage: restoredTcgLanguage }
            : {}),
          tcgDisplayCurrency: restoredTcgCurrency,
          ...(typeof stored?.soundEnabled === 'boolean' ? { soundEnabled: stored.soundEnabled } : {}),
          ...(typeof stored?.animatedSprites === 'boolean' ? { animatedSprites: stored.animatedSprites } : {}),
        };
      },
    }
  )
);
