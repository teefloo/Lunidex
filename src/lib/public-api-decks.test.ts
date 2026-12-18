import { describe, expect, it } from 'vitest';
import { getDeckDetail, listDecks } from '@/lib/public-api-decks';

describe('TCG deck projection', () => {
  it('returns only deck fields and not unrelated stored properties', () => {
    const deck = {
      id: 'deck-a', name: 'First', createdAt: '2026-12-17T12:00:00.000Z', futurePrivateData: 'private',
      cards: [{ cardId: 'base1-001', quantity: 1, futurePrivateData: 'private' }],
    };
    const state = { tcgDecks: [deck], otherData: 'private' };
    expect(listDecks(state)).toEqual([{
      id: 'deck-a', name: 'First', createdAt: '2026-12-17T12:00:00.000Z',
      cards: [{ cardId: 'base1-001', quantity: 1 }],
    }]);
    expect(getDeckDetail(state, 'deck-a')).toMatchObject({
      snapshot: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  });

  it('fails safely for malformed saved data instead of silently dropping it', () => {
    expect(() => listDecks({ tcgDecks: [{ id: 'deck-a', cards: [{ cardId: 'base1-001', quantity: -1 }] }] }))
      .toThrow(expect.objectContaining({ code: 'INVALID_SAVED_STATE' }));
  });
});
