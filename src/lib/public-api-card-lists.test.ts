import { describe, expect, it, vi } from 'vitest';
import type { PostgresSql } from '@/lib/database/postgres';
import { getCardNote, listWishlist, setCardNote, setWishlistCard } from '@/lib/public-api-card-lists';

const USER_ID = '00000000-0000-4000-8000-000000000001';
const KEY_ID = 'test-key';
const BEFORE = '2026-09-26 10:00:00.000001+00';
const AFTER = '2026-09-26 10:01:00.000001+00';

function database(initial: Record<string, unknown>, rejectWrite = false) {
  let data = initial;
  let updatedAt = BEFORE;
  const sql = vi.fn(async (statement: TemplateStringsArray, ...args: unknown[]) => {
    const query = statement.join('?');
    if (query.includes('select data')) {
      expect(args).toEqual([USER_ID]);
      return [{ data, updated_at: updatedAt }];
    }
    if (query.includes('update public.user_state')) {
      expect(args.slice(1)).toEqual([USER_ID, updatedAt]);
      if (rejectWrite) return [];
      data = JSON.parse(String(args[0]));
      updatedAt = AFTER;
      return [{ updated_at: updatedAt }];
    }
    throw new Error('Unexpected SQL');
  });
  return { sql: sql as unknown as PostgresSql, get data() { return data; }, query: sql };
}

describe('account card lists', () => {
  it('adds and removes a wishlist ID idempotently and preserves distinct features', async () => {
    const db = database({ tcgWishlistCards: ['base1-2'], favorites: [25] });
    await expect(setWishlistCard(db.sql, USER_ID, KEY_ID, 'base1-1', true))
      .resolves.toMatchObject({ cardId: 'base1-1', present: true, updatedAt: AFTER });
    expect(listWishlist(db.data)).toEqual([{ cardId: 'base1-1' }, { cardId: 'base1-2' }]);
    db.query.mockClear();
    await setWishlistCard(db.sql, USER_ID, KEY_ID, 'base1-1', true);
    expect(db.query).toHaveBeenCalledTimes(1);
    await setWishlistCard(db.sql, USER_ID, KEY_ID, 'base1-1', false);
    expect(db.data).toMatchObject({
      favorites: [25], tcgWishlistCards: ['base1-2'],
      __sync: { collections: { tcgWishlistCards: { 'base1-1': { present: false } } } },
    });
  });

  it('changes a private note and clears it without modifying card ownership or wishlist', async () => {
    const db = database({ tcgWishlistCards: ['base1-1'], tcgCardNotes: [] });
    await setCardNote(db.sql, USER_ID, KEY_ID, 'base1-1', 'À échanger');
    expect(getCardNote(db.data, 'base1-1')).toMatchObject({
      cardId: 'base1-1', note: 'À échanger', state: 'wishlist',
    });
    expect(db.data).toMatchObject({
      tcgOwnedCards: [], __sync: { fields: { tcgCardNotes: { deviceId: 'api:test-key' } } },
    });
    await setCardNote(db.sql, USER_ID, KEY_ID, 'base1-1', '');
    expect(getCardNote(db.data, 'base1-1')).toEqual({ cardId: 'base1-1', note: null });
    expect(db.data.tcgWishlistCards).toEqual(['base1-1']);
    await expect(setCardNote(db.sql, USER_ID, KEY_ID, 'base1-1', 'x'.repeat(4001)))
      .rejects.toMatchObject({ status: 422 });
  });

  it('does not overwrite an account after repeated concurrent writes', async () => {
    const db = database({ tcgWishlistCards: ['base1-2'] }, true);
    await expect(setWishlistCard(db.sql, USER_ID, KEY_ID, 'base1-1', true))
      .rejects.toMatchObject({ status: 409, code: 'STATE_CONFLICT' });
    expect(db.data.tcgWishlistCards).toEqual(['base1-2']);
  });
});

it('preserves mixed-case catalogue IDs used by the browser while matching aliases case-insensitively', async () => {
  const db = database({ tcgWishlistCards: [], tcgCardNotes: [] });
  await setWishlistCard(db.sql, USER_ID, KEY_ID, 'swshp-SWSH179', true);
  await setWishlistCard(db.sql, USER_ID, KEY_ID, 'swshp-swsh179', true);
  expect(listWishlist(db.data)).toEqual([{ cardId: 'swshp-SWSH179' }]);
  await setCardNote(db.sql, USER_ID, KEY_ID, 'swshp-SWSH179', 'First');
  await setCardNote(db.sql, USER_ID, KEY_ID, 'swshp-swsh179', 'Updated');
  expect(getCardNote(db.data, 'SWSHP-SWSH179')).toMatchObject({ cardId: 'swshp-SWSH179', note: 'Updated' });
});
