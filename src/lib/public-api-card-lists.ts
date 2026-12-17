import type { PostgresSql } from '@/lib/database/postgres';
import { PublicCardError } from '@/lib/public-api-tcg';
import { persistTcgAccountState } from '@/lib/public-api-user-state';
import { normalizeTcgCardId } from '@/lib/tcg-owned-cards';
import type { TcgApiState } from '@/lib/tcg-api-sync';
import type { TCGUserCardEntry } from '@/types/tcg';

const MAX_WISHLIST_CARDS = 5_000;
const MAX_NOTE_LENGTH = 4_000;

function cardIdOrError(value: string): string {
  if (!normalizeTcgCardId(value)) throw new PublicCardError(422, 'VALIDATION_ERROR', 'cardId is invalid.');
  // TCGdex IDs such as swshp-SWSH179 must retain their spelling in the
  // browser's exact-match lists. Normalize only for matching.
  return value.normalize('NFKC').trim();
}

function wishlistCards(state: TcgApiState): string[] {
  return Array.isArray(state.tcgWishlistCards)
    ? state.tcgWishlistCards.filter((value): value is string => typeof value === 'string')
    : [];
}

export function listWishlist(state: TcgApiState): { cardId: string }[] {
  const ids = new Map<string, string>();
  for (const value of wishlistCards(state)) {
    const canonicalKey = normalizeTcgCardId(value);
    if (canonicalKey && !ids.has(canonicalKey)) ids.set(canonicalKey, value);
  }
  return [...ids.values()].sort().map((cardId) => ({ cardId }));
}

export async function setWishlistCard(sql: PostgresSql, userId: string, keyId: string, rawCardId: string, present: unknown) {
  const cardId = cardIdOrError(rawCardId);
  if (typeof present !== 'boolean') {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'present must be a boolean.');
  }

  return persistTcgAccountState(sql, userId, keyId, ({ state }) => {
    const ids = wishlistCards(state);
    const matchKey = normalizeTcgCardId(cardId);
    const matches = (value: string) => normalizeTcgCardId(value) === matchKey;
    const previous = ids.find(matches);
    const unchanged = (previous !== undefined) === present;
    const result = { cardId: previous ?? cardId, present };
    if (unchanged) return { nextState: state, result, unchanged };
    if (present && ids.length >= MAX_WISHLIST_CARDS) {
      throw new PublicCardError(422, 'COLLECTION_LIMIT_REACHED', 'The wishlist is at its 5000-card limit.');
    }

    return {
      nextState: { ...state, tcgWishlistCards: present ? [...ids, cardId] : ids.filter((value) => !matches(value)) },
      result,
    };
  });
}

function isCardNoteState(value: unknown): value is TCGUserCardEntry['state'] {
  return value === 'owned' || value === 'wishlist';
}

function cardNoteRecords(state: TcgApiState): Record<string, unknown>[] {
  return Array.isArray(state.tcgCardNotes)
    ? state.tcgCardNotes.filter((value): value is Record<string, unknown> => (
      typeof value === 'object' && value !== null && !Array.isArray(value)
    ))
    : [];
}

function matchesCard(entry: Record<string, unknown>, cardId: string) {
  return typeof entry.cardId === 'string' && normalizeTcgCardId(entry.cardId) === normalizeTcgCardId(cardId);
}

export function getCardNote(state: TcgApiState, rawCardId: string) {
  const cardId = cardIdOrError(rawCardId);
  const entry = cardNoteRecords(state).find((candidate) => matchesCard(candidate, cardId));
  return {
    cardId: typeof entry?.cardId === 'string' ? entry.cardId : cardId,
    note: typeof entry?.note === 'string' ? entry.note : null,
    ...(isCardNoteState(entry?.state) ? { state: entry.state } : {}),
  };
}

export async function setCardNote(
  sql: PostgresSql, userId: string, keyId: string, rawCardId: string, note: unknown, noteState?: unknown,
) {
  const cardId = cardIdOrError(rawCardId);
  if (typeof note !== 'string' || note.length > MAX_NOTE_LENGTH || (noteState !== undefined && !isCardNoteState(noteState))) {
    throw new PublicCardError(422, 'VALIDATION_ERROR', 'A note up to 4000 characters and an optional valid state are required.');
  }
  const trimmed = note.trim();
  return persistTcgAccountState(sql, userId, keyId, ({ state }) => {
    const entries = cardNoteRecords(state);
    const previous = getCardNote(state, cardId);
    const removed = entries.filter((entry) => !matchesCard(entry, cardId));
    const nextState = noteState ?? previous.state ?? (
      wishlistCards(state).some((value) => normalizeTcgCardId(value) === normalizeTcgCardId(cardId)) ? 'wishlist' : 'owned'
    );

    const result = trimmed
      ? { cardId: previous.cardId, note: trimmed, state: nextState }
      : { cardId: previous.cardId, note: null };
    const unchanged = trimmed ? previous.note === trimmed && previous.state === nextState : removed.length === entries.length;
    const notes = trimmed ? [{ ...result, updatedAt: new Date().toISOString() }, ...removed] : removed;
    return { nextState: { ...state, tcgCardNotes: notes }, result, unchanged };
  });
}
