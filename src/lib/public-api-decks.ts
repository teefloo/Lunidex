import { randomUUID } from 'node:crypto';
import { normalizeTCGCardLanguage } from '@primedex/core/lib/tcg-language';
import { getTCGCardCached } from '@/lib/api/server-cache';
import type { PostgresSql } from '@/lib/database/postgres';
import { hashRequestBody } from '@/lib/public-api';
import { PublicCardError } from '@/lib/public-api-tcg';
import { persistTcgAccountState } from '@/lib/public-api-user-state';
import { normalizeTcgCardId } from '@/lib/tcg-owned-cards';
import type { TcgApiState } from '@/lib/tcg-api-sync';
import type { TCGDeck, TCGDeckCard } from '@/types/tcg';

const DECK_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_CARDS = 60;

// TCGdex localizes the category and its canonical "Normal" subtype.
// Keep an exact allowlist so a special or unclassified Energy stays capped.
const ENERGY_CATEGORY_LABELS = new Set(['energy', 'énergie', 'energie', 'energía', 'energia']);
const BASIC_ENERGY_LABELS = new Set(['basic', 'normal', 'de base', 'basis', 'base', 'básico']);

function normalizeTcgLabel(value: unknown): string {
  return typeof value === 'string' ? value.normalize('NFKC').trim().toLowerCase() : '';
}

function invalidSavedDecks(): never {
  throw new PublicCardError(500, 'INVALID_SAVED_STATE', 'The saved TCG decks are invalid.');
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function readDecks(state: TcgApiState): TCGDeck[] {
  if (state.tcgDecks === undefined) return [];
  if (!Array.isArray(state.tcgDecks)) invalidSavedDecks();
  const ids = new Set<string>();
  return state.tcgDecks.map((value: unknown) => {
    const deck = object(value);
    if (!deck || typeof deck.id !== 'string' || !DECK_ID.test(deck.id) || ids.has(deck.id)
      || typeof deck.name !== 'string' || typeof deck.createdAt !== 'string' || !Array.isArray(deck.cards)) {
      invalidSavedDecks();
    }
    const cardIds = new Set<string>();
    for (const value of deck.cards as unknown[]) {
      const card = object(value);
      const cardId = normalizeTcgCardId(card?.cardId);
      if (!card || !cardId || cardIds.has(cardId) || typeof card.quantity !== 'number'
        || !Number.isSafeInteger(card.quantity) || card.quantity < 1) {
        invalidSavedDecks();
      }
      cardIds.add(cardId);
    }
    ids.add(deck.id);
    // Keep original records for persistence; projection is applied only to
    // API responses so this operation does not strip unrelated saved fields.
    return value as TCGDeck;
  });
}

function projectDeck(deck: TCGDeck): TCGDeck {
  return {
    id: deck.id,
    name: deck.name,
    createdAt: deck.createdAt,
    cards: deck.cards.map(({ cardId, quantity }) => ({ cardId, quantity })),
  };
}

function matchDeck(decks: TCGDeck[], deckId: string): TCGDeck {
  if (!DECK_ID.test(deckId)) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'deckId is invalid.');
  }
  const deck = decks.find((entry) => entry.id === deckId);
  if (!deck) throw new PublicCardError(404, 'NOT_FOUND', 'The TCG deck was not found.');
  return deck;
}

function checkSnapshot(deck: TCGDeck, expectedSnapshot: unknown): void {
  if (expectedSnapshot === undefined) return;
  if (typeof expectedSnapshot !== 'string' || !/^[a-f0-9]{64}$/.test(expectedSnapshot)) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'expectedSnapshot is invalid.');
  }
  if (expectedSnapshot !== hashRequestBody(projectDeck(deck))) {
    throw new PublicCardError(409, 'CONFLICT', 'The deck changed. Reload and try again.');
  }
}

function parseName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 120) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'name must be between 1 and 120 characters.');
  }
  return name;
}

export function listDecks(state: TcgApiState): TCGDeck[] {
  return readDecks(state).map(projectDeck);
}

export function getDeckDetail(state: TcgApiState, deckId: string) {
  const deck = projectDeck(matchDeck(readDecks(state), deckId));
  return { deck, snapshot: hashRequestBody(deck) };
}

export async function createDeck(sql: PostgresSql, userId: string, keyId: string, nameInput: unknown) {
  const name = parseName(nameInput);
  const deck: TCGDeck = { id: `deck-${randomUUID()}`, name, cards: [], createdAt: new Date().toISOString() };
  return persistTcgAccountState(sql, userId, keyId, ({ state }) => ({
    nextState: { ...state, tcgDecks: [...readDecks(state), deck] },
    result: { deck },
  }));
}

export async function renameDeck(
  sql: PostgresSql,
  userId: string,
  keyId: string,
  deckId: string,
  nameInput: unknown,
  expectedSnapshot: unknown,
) {
  const name = parseName(nameInput);
  return persistTcgAccountState(sql, userId, keyId, ({ state }) => {
    const decks = readDecks(state);
    const deck = matchDeck(decks, deckId);
    checkSnapshot(deck, expectedSnapshot);
    const renamed = { ...deck, name };
    return {
      nextState: { ...state, tcgDecks: decks.map((entry) => entry.id === deckId ? renamed : entry) },
      result: { deck: projectDeck(renamed) },
      unchanged: deck.name === renamed.name,
    };
  });
}

export async function deleteDeck(
  sql: PostgresSql,
  userId: string,
  keyId: string,
  deckId: string,
  confirm: unknown,
  expectedSnapshot: unknown,
) {
  if (confirm !== true) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'Set confirm to true to delete this deck.');
  }
  return persistTcgAccountState(sql, userId, keyId, ({ state }) => {
    const decks = readDecks(state);
    const deck = matchDeck(decks, deckId);
    checkSnapshot(deck, expectedSnapshot);
    return {
      nextState: { ...state, tcgDecks: decks.filter((entry) => entry.id !== deckId) },
      result: { deckId },
    };
  });
}

export async function setDeckCardQuantity(
  sql: PostgresSql,
  userId: string,
  keyId: string,
  deckId: string,
  rawCardId: string,
  input: { quantity: unknown; language: unknown; expectedSnapshot: unknown },
) {
  const cardId = normalizeTcgCardId(rawCardId);
  const language = normalizeTCGCardLanguage(input.language);
  const { quantity } = input;
  if (!cardId || !language || typeof quantity !== 'number'
    || !Number.isInteger(quantity) || quantity < 0 || quantity > MAX_CARDS) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'A valid cardId, language and quantity from 0 to 60 are required.');
  }

  return persistTcgAccountState(sql, userId, keyId, async ({ state }) => {
    const decks = readDecks(state);
    const deck = matchDeck(decks, deckId);
    checkSnapshot(deck, input.expectedSnapshot);
    const existing = deck.cards.find((card) => normalizeTcgCardId(card.cardId) === cardId);
    const previousQuantity = existing?.quantity ?? 0;
    if (quantity === previousQuantity) {
      return { nextState: state, result: { deck: projectDeck(deck) }, unchanged: true };
    }
    let catalogueCardId = existing?.cardId ?? rawCardId.normalize('NFKC').trim();
    if (quantity > previousQuantity) {
      const total = deck.cards.reduce((sum, card) => sum + card.quantity, 0);
      if (total - previousQuantity + quantity > MAX_CARDS) {
        throw new PublicCardError(422, 'DECK_LIMIT_REACHED', 'A deck can contain at most 60 cards.');
      }
      const metadata = await getTCGCardCached(catalogueCardId, language);
      if (!metadata || normalizeTcgCardId(metadata.id) !== cardId) {
        throw new PublicCardError(502, 'CARD_DATA_UNAVAILABLE', 'Card data could not be verified.');
      }
      catalogueCardId = metadata.id;
      const basicEnergy = ENERGY_CATEGORY_LABELS.has(normalizeTcgLabel(metadata.category))
        && BASIC_ENERGY_LABELS.has(normalizeTcgLabel(metadata.energyType));
      if (quantity > 4 && !basicEnergy) {
        throw new PublicCardError(422, 'DECK_COPY_LIMIT_REACHED', 'Only basic Energy cards can exceed four copies.');
      }
    }

    const cards: TCGDeckCard[] = quantity === 0
      ? deck.cards.filter((card) => card !== existing)
      : existing
        ? deck.cards.map((card) => card === existing ? { ...card, quantity } : card)
        : [...deck.cards, { cardId: catalogueCardId, quantity }];
    const updated = { ...deck, cards };
    return {
      nextState: { ...state, tcgDecks: decks.map((entry) => entry.id === deckId ? updated : entry) },
      result: { deck: projectDeck(updated) },
    };
  });
}
