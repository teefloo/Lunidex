import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { encodeTCGCollectionCardKey, encodeTCGCollectionKey } from '@primedex/core/lib/tcg-collections';
import { getTCGCustomCollectionCardIdentity } from '@primedex/core/lib/tcg-custom-collections';
import type { PostgresSql } from '@/lib/database/postgres';
import { createApiKeyMaterial, sha256 } from '@/lib/public-api';
import {
  addCardsToBinder,
  createBinder,
  getBinderDetail,
  getBinderLayout,
  listBinders,
  moveBinderCard,
  moveCardsBetweenBinders,
  removeCardsFromBinder,
  setBinderCardQuantity,
  setBinderLayout,
  updateBinder,
} from '@/lib/public-api-binders';
import { GET as getBindersRoute, POST as postBinderRoute } from '@/app/(request-rendered)/api/v1/binders/route';
import { DELETE as deleteBinderRoute, GET as getBinderRoute, PATCH as patchBinderRoute } from '@/app/(request-rendered)/api/v1/binders/[binderId]/route';
import { GET as getBinderLayoutRoute, PUT as putBinderLayoutRoute } from '@/app/(request-rendered)/api/v1/binders/[binderId]/layout/route';
import { POST as postMoveBinderLayoutRoute } from '@/app/(request-rendered)/api/v1/binders/[binderId]/layout/move/route';
import { POST as postBinderCardsRoute } from '@/app/(request-rendered)/api/v1/binders/[binderId]/cards/route';
import { PUT as putBinderCardRoute } from '@/app/(request-rendered)/api/v1/binders/[binderId]/cards/[cardId]/route';
import { POST as postRemoveBinderCardsRoute } from '@/app/(request-rendered)/api/v1/binders/[binderId]/cards/remove/route';
import { POST as postMoveBinderCardsRoute } from '@/app/(request-rendered)/api/v1/binders/[binderId]/cards/move/route';

const { getTCGCardCached, getPostgresClient } = vi.hoisted(() => ({
  getTCGCardCached: vi.fn(),
  getPostgresClient: vi.fn(),
}));

vi.mock('@/lib/api/server-cache', () => ({ getTCGCardCached }));
vi.mock('@/lib/database/postgres', () => ({ getPostgresClient }));

const USER_A = '00000000-0000-4000-8000-000000000001';
const USER_B = '00000000-0000-4000-8000-000000000002';
const BINDER_1 = '11111111-1111-4111-8111-111111111111';
const BINDER_2 = '22222222-2222-4222-8222-222222222222';
const BINDER_OTHER_USER = '33333333-3333-4333-8333-333333333333';

interface UserStore {
  data: Record<string, unknown>;
  updatedAt: string;
}

function createFakeDb(initialUsers: Record<string, UserStore>) {
  const users = new Map<string, UserStore>(
    Object.entries(initialUsers).map(([id, entry]) => [id, {
      data: structuredClone(entry.data),
      updatedAt: entry.updatedAt,
    }]),
  );

  const readKey = createApiKeyMaterial();
  const writeKey = createApiKeyMaterial();
  const userBWriteKey = createApiKeyMaterial();

  const keys = new Map<string, { id: string; user_id: string; key_hash: string; permission: 'read' | 'read_write'; deletion_state: string }>([
    [readKey.id, { id: readKey.id, user_id: USER_A, key_hash: sha256(readKey.token), permission: 'read', deletion_state: 'active' }],
    [writeKey.id, { id: writeKey.id, user_id: USER_A, key_hash: sha256(writeKey.token), permission: 'read_write', deletion_state: 'active' }],
    [userBWriteKey.id, { id: userBWriteKey.id, user_id: USER_B, key_hash: sha256(userBWriteKey.token), permission: 'read_write', deletion_state: 'active' }],
  ]);

  let seq = 0;
  const query = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const statement = strings.join('?');
    if (statement.includes('from app.users')) {
      return [{ deletion_state: 'active' }];
    }
    if (statement.includes('from public.api_keys')) {
      const keyId = String(values[0]).toLowerCase();
      const row = keys.get(keyId);
      return row ? [row] : [];
    }
    if (statement.includes('public.api_quota_buckets')) {
      return [];
    }
    if (statement.includes('update public.api_keys')) {
      return [];
    }
    if (statement.includes('select data, updated_at::text as updated_at')) {
      const userId = String(values[0]).toLowerCase();
      const row = users.get(userId);
      return row ? [{ data: structuredClone(row.data), updated_at: row.updatedAt }] : [];
    }
    if (statement.includes('insert into public.user_state')) {
      const userId = String(values[0]).toLowerCase();
      if (users.has(userId)) return [];
      const data = JSON.parse(String(values[1])) as Record<string, unknown>;
      seq += 1;
      const updatedAt = `2026-10-01T00:00:${String(seq).padStart(2, '0')}.000Z`;
      users.set(userId, { data, updatedAt });
      return [{ data: structuredClone(data), updated_at: updatedAt }];
    }
    if (statement.includes('update public.user_state')) {
      const data = JSON.parse(String(values[0])) as Record<string, unknown>;
      const userId = String(values[1]).toLowerCase();
      const expectedUpdatedAt = String(values[2]);
      const current = users.get(userId);
      if (!current || current.updatedAt !== expectedUpdatedAt) return [];
      seq += 1;
      const updatedAt = `2026-10-01T00:00:${String(seq).padStart(2, '0')}.000Z`;
      users.set(userId, { data, updatedAt });
      return [{ data: structuredClone(data), updated_at: updatedAt }];
    }
    throw new Error(`Unexpected SQL in binder test: ${statement}`);
  });

  const sql = Object.assign(query, {
    transaction: vi.fn(async (buildQueries: (tx: typeof query) => Promise<unknown>[]) => {
      const tx = vi.fn(async (strings: TemplateStringsArray) => {
        const statement = strings.join('?');
        if (statement.includes('update public.api_quota_buckets')) {
          return [{ bucket_type: 'minute' }, { bucket_type: 'day' }];
        }
        if (statement.includes('from app.users')) {
          return [{ id: USER_A }];
        }
        return [];
      });
      return Promise.all(buildQueries(tx as unknown as typeof query));
    }),
  });

  return {
    sql: sql as unknown as PostgresSql,
    readToken: readKey.token,
    writeToken: writeKey.token,
    userBToken: userBWriteKey.token,
    getUserState: (userId: string) => users.get(userId)?.data,
  };
}

function makeCardMeta(id: string, name: string, setId = 'sv03', variants: Record<string, boolean> = { normal: true, reverse: true, holo: true }) {
  return {
    id,
    localId: id.split('-')[1] ?? '001',
    name,
    set: { id: setId, name: 'Obsidian Flames', cardCount: { official: 197 } },
    variants,
  };
}

function makeRequest(url: string, options: { method?: string; token?: string; body?: unknown } = {}) {
  const headers = new Headers();
  if (options.token) headers.set('authorization', `Bearer ${options.token}`);
  if (options.body !== undefined) headers.set('content-type', 'application/json');
  return new NextRequest(url, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
}

describe('public API custom binders', () => {
  beforeEach(() => {
    getTCGCardCached.mockReset();
    getPostgresClient.mockReset();
    getTCGCardCached.mockImplementation(async (cardId: string) => {
      if (cardId === 'sv03-1') return makeCardMeta('sv03-1', 'Oddish', 'sv03', { normal: true, reverse: true });
      if (cardId === 'sv03-2') return makeCardMeta('sv03-2', 'Gloom', 'sv03', { normal: true, holo: true });
      if (cardId === 'base1-4') return makeCardMeta('base1-4', 'Charizard', 'base1', { holo: true });
      return null;
    });
  });

  it('lists and filters binders with diacritic-insensitive relevance sorting', () => {
    const state = {
      tcgCustomCollections: [
        { id: BINDER_1, name: 'Pokémon Échange', description: 'Cartes rares', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
        { id: BINDER_2, name: 'Echange', description: 'Doublons', createdAt: '2026-01-02T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' },
        { id: BINDER_OTHER_USER, name: 'Vault', description: 'Pour echange éventuel', createdAt: '2026-01-03T00:00:00.000Z', updatedAt: '2026-01-03T00:00:00.000Z' },
      ],
      tcgCustomCollectionCards: [
        { collectionId: BINDER_1, cardId: 'sv03-1', language: 'fr', cardName: 'Mystherbe', addedAt: '2026-01-01T00:00:00.000Z', quantity: 3 },
        { collectionId: BINDER_1, cardId: 'sv03-2', language: 'fr', cardName: 'Ortide', addedAt: '2026-01-01T00:00:00.000Z', quantity: 0 },
      ],
    };

    const all = listBinders(state);
    expect(all[0]).toMatchObject({ id: BINDER_1, cardCount: 2, physicalCount: 3 });

    const filtered = listBinders(state, { query: 'échange' });
    expect(filtered.map((b) => b.id)).toEqual([BINDER_2, BINDER_1, BINDER_OTHER_USER]);
  });

  it('creates and updates binders while preserving omitted fields', async () => {
    const db = createFakeDb({
      [USER_A]: { data: { tcgCollectionModelVersion: 3 }, updatedAt: '2026-09-01T00:00:00.000Z' },
    });

    const created = await createBinder(db.sql, USER_A, 'key-1', {
      name: 'Trade Binder',
      description: 'Initial desc',
    });
    expect(created.binder.name).toBe('Trade Binder');
    expect(created.binder.description).toBe('Initial desc');

    const updatedName = await updateBinder(db.sql, USER_A, 'key-1', created.binder.id, {
      name: 'Renamed Binder',
    });
    expect(updatedName.binder.name).toBe('Renamed Binder');
    expect(updatedName.binder.description).toBe('Initial desc');

    const updatedDesc = await updateBinder(db.sql, USER_A, 'key-1', created.binder.id, {
      description: null,
    });
    expect(updatedDesc.binder.name).toBe('Renamed Binder');
    expect(updatedDesc.binder.description).toBeNull();
  });

  it('requires owner write access and explicit confirmation to remove only a binder', async () => {
    const key = encodeTCGCollectionKey('en', 'sv03')!;
    const owned = encodeTCGCollectionCardKey(key, 'sv03-1', 'normal', 2)!;
    const time = '2026-01-01T00:00:00.000Z';
    const db = createFakeDb({
      [USER_A]: {
        data: {
          tcgCollectionModelVersion: 3,
          tcgOwnedCards: ['sv03-1'],
          tcgCollections: [key],
          tcgCollectionCards: [owned],
          tcgCustomCollections: [
            { id: BINDER_1, name: 'Keep', createdAt: time, updatedAt: time },
            { id: BINDER_2, name: 'Remove', createdAt: time, updatedAt: time },
          ],
          tcgCustomCollectionCards: [
            { collectionId: BINDER_2, cardId: 'sv03-1', language: 'en', cardName: 'Oddish', addedAt: time, quantity: 2 },
          ],
          tcgCustomCollectionLayouts: [{ collectionId: BINDER_2, gridPreset: '3x3', cardOrder: [] }],
        },
        updatedAt: time,
      },
      [USER_B]: { data: {}, updatedAt: time },
    });
    getPostgresClient.mockReturnValue(db.sql);
    const url = 'http://localhost/api/v1/binders/' + BINDER_2;
    const context = { params: Promise.resolve({ binderId: BINDER_2 }) };
    const remove = (token: string, body: unknown) => deleteBinderRoute(makeRequest(url, { method: 'DELETE', token, body }), context);
    expect((await remove(db.readToken, { confirm: true })).status).toBe(403);
    expect((await remove(db.userBToken, { confirm: true })).status).toBe(404);
    expect((await remove(db.writeToken, { confirm: false })).status).toBe(422);
    expect((await remove(db.writeToken, { confirm: true, expectedSnapshot: 'stale' })).status).toBe(409);
    const detail = await getBinderRoute(makeRequest(url, { token: db.writeToken }), context);
    const snapshot = (await detail.json()).meta.snapshot;
    const response = await remove(db.writeToken, { confirm: true, expectedSnapshot: snapshot });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ data: { binderId: BINDER_2 } });
    expect(db.getUserState(USER_A)).toMatchObject({
      tcgOwnedCards: ['sv03-1'], tcgCollectionCards: [owned],
      tcgCustomCollections: [{ id: BINDER_1 }],
      tcgCustomCollectionCards: [], tcgCustomCollectionLayouts: [],
      __sync: { collections: { tcgCustomCollections: { [BINDER_2]: { present: false } } } },
    });
  });

  it('deduplicates intra-batch cards, handles onDuplicate policies, and syncs global deficit without duplicating existing holdings', async () => {
    const existingCollectionKey = encodeTCGCollectionKey('en', 'sv03')!;
    const db = createFakeDb({
      [USER_A]: {
        data: {
          tcgCollectionModelVersion: 3,
          tcgCollections: [existingCollectionKey],
          tcgCollectionCards: [encodeTCGCollectionCardKey(existingCollectionKey, 'sv03-1', 'normal', 2)!],
          tcgActiveCollections: [existingCollectionKey],
          tcgOwnedCards: ['sv03-1'],
          tcgCustomCollections: [
            { id: BINDER_1, name: 'Main', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
          ],
          tcgCustomCollectionCards: [],
          tcgCustomCollectionLayouts: [
            { collectionId: BINDER_1, gridPreset: '3x3', cardOrder: [] },
          ],
        },
        updatedAt: '2026-09-01T00:00:00.000Z',
      },
    });

    // Intra-batch: 2 normal + 1 reverse = 3 total in binder for sv03-1 (en).
    // Global already has 2 normal, so deficit is 1 -> only 1 reverse added globally!
    const addResult = await addCardsToBinder(db.sql, USER_A, 'key-1', BINDER_1, {
      cards: [
        { cardId: 'sv03-1', language: 'en', variant: 'normal', quantity: 2 },
        { cardId: 'sv03-1', language: 'en', variant: 'reverse', quantity: 1 },
        { cardId: 'sv03-2', language: 'fr', variant: 'holo', quantity: 2 },
      ],
      onDuplicate: 'increment',
      syncCollection: true,
    });

    expect(addResult.binder).toMatchObject({ cardCount: 2, physicalCount: 5 });
    expect(addResult.results).toEqual([
      { cardId: 'sv03-1', language: 'en', status: 'added', quantity: 3 },
      { cardId: 'sv03-2', language: 'fr', status: 'added', quantity: 2 },
    ]);

    const stateAfterAdd = db.getUserState(USER_A)!;
    expect(stateAfterAdd.tcgCollectionCards).toContain(encodeTCGCollectionCardKey(existingCollectionKey, 'sv03-1', 'normal', 2));
    expect(stateAfterAdd.tcgCollectionCards).toContain(encodeTCGCollectionCardKey(existingCollectionKey, 'sv03-1', 'reverse', 1));
    expect(stateAfterAdd.tcgCollectionCards).toContain(
      encodeTCGCollectionCardKey(encodeTCGCollectionKey('fr', 'sv03')!, 'sv03-2', 'holo', 2),
    );

    // Test onDuplicate: 'skip'
    const skipResult = await addCardsToBinder(db.sql, USER_A, 'key-1', BINDER_1, {
      cards: [{ cardId: 'sv03-1', language: 'en', variant: 'normal', quantity: 5 }],
      onDuplicate: 'skip',
      syncCollection: true,
    });
    expect(skipResult.results).toEqual([{ cardId: 'sv03-1', language: 'en', status: 'skipped', quantity: 3 }]);

    // Test onDuplicate: 'set' with syncCollection: false
    const setResult = await addCardsToBinder(db.sql, USER_A, 'key-1', BINDER_1, {
      cards: [{ cardId: 'sv03-1', language: 'en', variant: 'normal', quantity: 4 }],
      onDuplicate: 'set',
      syncCollection: false,
    });
    expect(setResult.results).toEqual([{ cardId: 'sv03-1', language: 'en', status: 'set', quantity: 4 }]);
    // Global holdings unchanged because syncCollection: false
    expect(db.getUserState(USER_A)!.tcgCollectionCards).toContain(
      encodeTCGCollectionCardKey(existingCollectionKey, 'sv03-1', 'normal', 2),
    );

    // Test setBinderCardQuantity syncing deficit
    const putResult = await setBinderCardQuantity(db.sql, USER_A, 'key-1', BINDER_1, 'sv03-1', {
      language: 'en',
      quantity: 5,
      variant: 'reverse',
      syncCollection: true,
    });
    expect(putResult.card.quantity).toBe(5);
    // Global had 2 normal + 1 reverse = 3, binder now 5 -> deficit 2 added to reverse => reverse = 3
    expect(db.getUserState(USER_A)!.tcgCollectionCards).toContain(
      encodeTCGCollectionCardKey(existingCollectionKey, 'sv03-1', 'reverse', 3),
    );
  });

  it('removes cards from a binder without deleting global holdings', async () => {
    const collectionKey = encodeTCGCollectionKey('en', 'sv03')!;
    const db = createFakeDb({
      [USER_A]: {
        data: {
          tcgCollectionModelVersion: 3,
          tcgCollections: [collectionKey],
          tcgCollectionCards: [encodeTCGCollectionCardKey(collectionKey, 'sv03-1', 'normal', 2)!],
          tcgActiveCollections: [collectionKey],
          tcgOwnedCards: ['sv03-1'],
          tcgCustomCollections: [
            { id: BINDER_1, name: 'Main', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
          ],
          tcgCustomCollectionCards: [
            { collectionId: BINDER_1, cardId: 'sv03-1', language: 'en', cardName: 'Oddish', addedAt: '2026-01-01T00:00:00.000Z', quantity: 2 },
          ],
        },
        updatedAt: '2026-09-01T00:00:00.000Z',
      },
    });

    const removed = await removeCardsFromBinder(db.sql, USER_A, 'key-1', BINDER_1, {
      cards: [
        { cardId: 'sv03-1', language: 'en' },
        { cardId: 'sv03-2', language: 'en' },
      ],
    });
    expect(removed.removed).toEqual([{ cardId: 'sv03-1', language: 'en' }]);
    expect(removed.notFound).toEqual([{ cardId: 'sv03-2', language: 'en' }]);
    expect(removed.binder.cardCount).toBe(0);
    // Global collection untouched
    expect(db.getUserState(USER_A)!.tcgCollectionCards).toEqual([
      encodeTCGCollectionCardKey(collectionKey, 'sv03-1', 'normal', 2),
    ]);
  });

  it('moves cards partially and totally between binders atomically without touching global holdings', async () => {
    const db = createFakeDb({
      [USER_A]: {
        data: {
          tcgCollectionModelVersion: 3,
          tcgCustomCollections: [
            { id: BINDER_1, name: 'Source', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
            { id: BINDER_2, name: 'Target', createdAt: '2026-01-02T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' },
          ],
          tcgCustomCollectionCards: [
            { collectionId: BINDER_1, cardId: 'sv03-1', language: 'en', cardName: 'Oddish', addedAt: '2026-01-01T00:00:00.000Z', quantity: 4 },
            { collectionId: BINDER_1, cardId: 'sv03-2', language: 'fr', cardName: 'Ortide', addedAt: '2026-01-01T00:00:00.000Z', quantity: 2 },
            { collectionId: BINDER_2, cardId: 'sv03-1', language: 'en', cardName: 'Oddish', addedAt: '2026-01-02T00:00:00.000Z', quantity: 1 },
          ],
        },
        updatedAt: '2026-09-01T00:00:00.000Z',
      },
    });

    // Atomic rejection if one card exceeds source quantity (no partial mutation)
    await expect(
      moveCardsBetweenBinders(db.sql, USER_A, 'key-1', BINDER_1, {
        targetBinderId: BINDER_2,
        cards: [
          { cardId: 'sv03-1', language: 'en', quantity: 2 },
          { cardId: 'sv03-2', language: 'fr', quantity: 99 },
        ],
      }),
    ).rejects.toMatchObject({ status: 422, code: 'VALIDATION_ERROR' });

    expect(getBinderDetail(db.getUserState(USER_A)!, BINDER_1).binder.physicalCount).toBe(6);

    // Partial move for sv03-1 (merge into target) + total move for sv03-2
    const moved = await moveCardsBetweenBinders(db.sql, USER_A, 'key-1', BINDER_1, {
      targetBinderId: BINDER_2,
      cards: [
        { cardId: 'sv03-1', language: 'en', quantity: 2 },
        { cardId: 'sv03-2', language: 'fr' },
      ],
    });

    expect(moved.sourceBinder).toMatchObject({ cardCount: 1, physicalCount: 2 });
    expect(moved.targetBinder).toMatchObject({ cardCount: 2, physicalCount: 5 });
    expect(moved.moved).toEqual([
      { cardId: 'sv03-1', language: 'en', quantity: 2 },
      { cardId: 'sv03-2', language: 'fr', quantity: 2 },
    ]);

    const cards = (db.getUserState(USER_A)!.tcgCustomCollectionCards as Array<{ collectionId: string; cardId: string; language: string; quantity?: number }>);
    const mergedTarget = cards.find(
      (c) => getTCGCustomCollectionCardIdentity(c.collectionId, c.cardId, c.language as 'en')
        === getTCGCustomCollectionCardIdentity(BINDER_2, 'sv03-1', 'en'),
    );
    expect(mergedTarget?.quantity).toBe(3);
  });

  it('enforces read vs read_write permissions and cross-user isolation across binder routes', async () => {
    const db = createFakeDb({
      [USER_A]: {
        data: {
          tcgCollectionModelVersion: 3,
          tcgCustomCollections: [
            { id: BINDER_1, name: 'User A Binder', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
          ],
          tcgCustomCollectionCards: [
            { collectionId: BINDER_1, cardId: 'sv03-1', language: 'en', cardName: 'Oddish', addedAt: '2026-01-01T00:00:00.000Z', quantity: 1 },
          ],
        },
        updatedAt: '2026-09-01T00:00:00.000Z',
      },
      [USER_B]: {
        data: {
          tcgCollectionModelVersion: 3,
          tcgCustomCollections: [
            { id: BINDER_OTHER_USER, name: 'User B Binder', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
          ],
          tcgCustomCollectionCards: [],
        },
        updatedAt: '2026-09-01T00:00:00.000Z',
      },
    });
    getPostgresClient.mockReturnValue(db.sql);

    // Read key can GET /binders and GET /binders/:binderId
    const listRes = await getBindersRoute(makeRequest('https://lunidex.app/api/v1/binders', { token: db.readToken }));
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json() as { data: Array<{ id: string }> };
    expect(listBody.data.map((b) => b.id)).toEqual([BINDER_1]);

    const detailRes = await getBinderRoute(
      makeRequest(`https://lunidex.app/api/v1/binders/${BINDER_1}`, { token: db.readToken }),
      { params: Promise.resolve({ binderId: BINDER_1 }) },
    );
    expect(detailRes.status).toBe(200);

    // Read key gets 403 on all write routes
    const postRes = await postBinderRoute(
      makeRequest('https://lunidex.app/api/v1/binders', { method: 'POST', token: db.readToken, body: { name: 'Nope' } }),
    );
    expect(postRes.status).toBe(403);

    const patchRes = await patchBinderRoute(
      makeRequest(`https://lunidex.app/api/v1/binders/${BINDER_1}`, { method: 'PATCH', token: db.readToken, body: { name: 'Nope' } }),
      { params: Promise.resolve({ binderId: BINDER_1 }) },
    );
    expect(patchRes.status).toBe(403);

    const addCardsRes = await postBinderCardsRoute(
      makeRequest(`https://lunidex.app/api/v1/binders/${BINDER_1}/cards`, {
        method: 'POST',
        token: db.readToken,
        body: { cards: [{ cardId: 'sv03-1', language: 'en' }] },
      }),
      { params: Promise.resolve({ binderId: BINDER_1 }) },
    );
    expect(addCardsRes.status).toBe(403);

    const putCardRes = await putBinderCardRoute(
      makeRequest(`https://lunidex.app/api/v1/binders/${BINDER_1}/cards/sv03-1`, {
        method: 'PUT',
        token: db.readToken,
        body: { language: 'en', quantity: 2 },
      }),
      { params: Promise.resolve({ binderId: BINDER_1, cardId: 'sv03-1' }) },
    );
    expect(putCardRes.status).toBe(403);

    const removeRes = await postRemoveBinderCardsRoute(
      makeRequest(`https://lunidex.app/api/v1/binders/${BINDER_1}/cards/remove`, {
        method: 'POST',
        token: db.readToken,
        body: { cards: [{ cardId: 'sv03-1', language: 'en' }] },
      }),
      { params: Promise.resolve({ binderId: BINDER_1 }) },
    );
    expect(removeRes.status).toBe(403);

    const moveRes = await postMoveBinderCardsRoute(
      makeRequest(`https://lunidex.app/api/v1/binders/${BINDER_1}/cards/move`, {
        method: 'POST',
        token: db.readToken,
        body: { targetBinderId: BINDER_2, cards: [{ cardId: 'sv03-1', language: 'en' }] },
      }),
      { params: Promise.resolve({ binderId: BINDER_1 }) },
    );
    expect(moveRes.status).toBe(403);

    // Cross-user isolation: User B gets 404 for User A's binder on read & write
    const crossRead = await getBinderRoute(
      makeRequest(`https://lunidex.app/api/v1/binders/${BINDER_1}`, { token: db.userBToken }),
      { params: Promise.resolve({ binderId: BINDER_1 }) },
    );
    expect(crossRead.status).toBe(404);

    const crossWrite = await patchBinderRoute(
      makeRequest(`https://lunidex.app/api/v1/binders/${BINDER_1}`, { method: 'PATCH', token: db.userBToken, body: { name: 'Hijack' } }),
      { params: Promise.resolve({ binderId: BINDER_1 }) },
    );
    expect(crossWrite.status).toBe(404);

    // Write key succeeds with 201 on POST /binders
    const createdRes = await postBinderRoute(
      makeRequest('https://lunidex.app/api/v1/binders', { method: 'POST', token: db.writeToken, body: { name: 'Created via API' } }),
    );
    expect(createdRes.status).toBe(201);
  });

  it('reads multi-page binder layouts with empty pockets and price-free metadata', async () => {
    const db = createFakeDb({
      [USER_A]: {
        updatedAt: '2026-10-01T00:00:00.000Z',
        data: {
          tcgCollectionModelVersion: 3,
          tcgCustomCollections: [
            { id: BINDER_1, name: '2x2 Binder', createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z' },
          ],
          tcgCustomCollectionCards: [
            { collectionId: BINDER_1, cardId: 'sv03-1', language: 'en', cardName: 'Oddish', addedAt: '2026-09-01T00:01:00.000Z', quantity: 2 },
            { collectionId: BINDER_1, cardId: 'sv03-1', language: 'fr', cardName: 'Mystherbe', addedAt: '2026-09-01T00:02:00.000Z', quantity: 1 },
            { collectionId: BINDER_1, cardId: 'sv03-2', language: 'en', cardName: 'Gloom', addedAt: '2026-09-01T00:03:00.000Z', quantity: 3 },
          ],
          tcgCustomCollectionLayouts: [
            {
              collectionId: BINDER_1,
              gridPreset: '2x2',
              cardOrder: [
                { cardId: 'sv03-1', language: 'en', copyIndex: 0, copyCount: 2 },
                { cardId: 'sv03-1', language: 'fr', copyIndex: 0 },
                { cardId: 'sv03-2', language: 'en', copyIndex: 0, copyCount: 3 },
              ],
            },
          ],
        },
      },
    });

    getTCGCardCached.mockImplementation(async (cardId: string, language: string) => ({
      id: cardId,
      localId: cardId.split('-')[1],
      name: `${cardId}-${language}`,
      rarity: 'Common',
      category: 'Pokemon',
      types: ['Grass'],
      stage: 'Basic',
      evolveFrom: undefined,
      dexId: [43],
      illustrator: 'Artist',
      image: `https://img.example/${cardId}.png`,
      set: { id: 'sv03', name: 'Obsidian Flames' },
      pricing: { cardmarket: { avg: 99.99 } },
      variants_detailed: [{ type: 'normal', pricing: { trend: 50 } }],
    }));

    getPostgresClient.mockReturnValue(db.sql);
    const fullLayout = await getBinderLayout(db.getUserState(USER_A)!, BINDER_1, { includeMetadata: true });
    expect(fullLayout.gridPreset).toBe('2x2');
    expect(fullLayout.dimensions).toEqual({ columns: 2, rows: 2, capacity: 4 });
    expect(fullLayout.totalPockets).toBe(6);
    expect(fullLayout.pageCount).toBe(2);
    expect(fullLayout.pages).toHaveLength(2);
    expect(fullLayout.pages[0].slots.map((slot) => slot.occupied)).toEqual([true, true, true, true]);
    expect(fullLayout.pages[1].slots.map((slot) => slot.occupied)).toEqual([true, true, false, false]);
    expect(fullLayout.pages[1].slots[2]).toEqual({ page: 2, slot: 3, position: 6, occupied: false, card: null });

    const firstMeta = fullLayout.pages[0].slots[0].card?.metadata;
    expect(firstMeta).toEqual({
      localId: '1',
      setId: 'sv03',
      setName: 'Obsidian Flames',
      rarity: 'Common',
      category: 'Pokemon',
      types: ['Grass'],
      stage: 'Basic',
      evolveFrom: null,
      dexId: [43],
      illustrator: 'Artist',
      image: 'https://img.example/sv03-1.png',
    });
    expect(firstMeta).not.toHaveProperty('pricing');
    expect(firstMeta).not.toHaveProperty('variants_detailed');

    // Route GET /layout?page=2&includeMetadata=false
    const routeRes = await getBinderLayoutRoute(
      makeRequest(`https://lunidex.app/api/v1/binders/${BINDER_1}/layout?page=2&includeMetadata=false`, { token: db.readToken }),
      { params: Promise.resolve({ binderId: BINDER_1 }) },
    );
    expect(routeRes.status).toBe(200);
    const routeJson = await routeRes.json() as { data: Awaited<ReturnType<typeof getBinderLayout>> };
    expect(routeJson.data.pages).toHaveLength(1);
    expect(routeJson.data.pages[0].page).toBe(2);
    expect(routeJson.data.pages[0].slots[0].card?.metadata).toBeUndefined();
  });

  it('moves, swaps, and moves cards across pages while preserving quantities, copies, and languages', async () => {
    const db = createFakeDb({
      [USER_A]: {
        updatedAt: '2026-10-01T00:00:00.000Z',
        data: {
          tcgCollectionModelVersion: 3,
          tcgCustomCollections: [
            { id: BINDER_1, name: 'Layout Binder', createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z' },
          ],
          tcgCustomCollectionCards: [
            { collectionId: BINDER_1, cardId: 'sv03-1', language: 'en', cardName: 'Oddish', addedAt: '2026-09-01T00:01:00.000Z', quantity: 3 },
            { collectionId: BINDER_1, cardId: 'sv03-1', language: 'fr', cardName: 'Mystherbe', addedAt: '2026-09-01T00:02:00.000Z', quantity: 1 },
            { collectionId: BINDER_1, cardId: 'sv03-2', language: 'en', cardName: 'Gloom', addedAt: '2026-09-01T00:03:00.000Z', quantity: 2 },
          ],
          tcgCustomCollectionLayouts: [
            {
              collectionId: BINDER_1,
              gridPreset: '2x2',
              cardOrder: [
                { cardId: 'sv03-1', language: 'en', copyIndex: 0, copyCount: 3 },
                { cardId: 'sv03-1', language: 'fr', copyIndex: 0 },
                { cardId: 'sv03-2', language: 'en', copyIndex: 0, copyCount: 2 },
              ],
            },
          ],
        },
      },
    });

    // 1. Swap across pages: sv03-1 (en, copyIndex 0) at page 1 slot 1 <-> sv03-2 (en, copyIndex 1) at page 2 slot 2
    const swapped = await moveBinderCard(db.sql, USER_A, 'key-1', BINDER_1, {
      cardId: 'sv03-1',
      language: 'en',
      copyIndex: 0,
      targetPage: 2,
      targetSlot: 2,
      mode: 'swap',
    });
    expect(swapped.move).toEqual({
      sourceIndex: 0,
      destinationIndex: 5,
      mode: 'swap',
      swappedWith: { cardId: 'sv03-2', language: 'en', copyIndex: 1 },
    });
    expect(swapped.layout.pages[0].slots[0].card).toMatchObject({ cardId: 'sv03-2', language: 'en', copyIndex: 1, quantity: 2 });
    expect(swapped.layout.pages[1].slots[1].card).toMatchObject({ cardId: 'sv03-1', language: 'en', copyIndex: 0, quantity: 3 });

    // 2. Swap onto an empty trailing slot on page 2 (slot 4) -> moves to last pocket (index 5) with swappedWith: null
    const movedToEmpty = await moveBinderCard(db.sql, USER_A, 'key-1', BINDER_1, {
      cardId: 'sv03-1',
      language: 'fr',
      copyIndex: 0,
      targetPage: 2,
      targetSlot: 4,
      mode: 'swap',
    });
    expect(movedToEmpty.move).toEqual({
      sourceIndex: 3,
      destinationIndex: 5,
      mode: 'swap',
      swappedWith: null,
    });
    expect(movedToEmpty.layout.pages[1].slots[1].card).toMatchObject({ cardId: 'sv03-1', language: 'fr', copyIndex: 0, quantity: 1 });

    // Verify binder card quantities and global collection were untouched
    const userData = db.getUserState(USER_A)!;
    expect(userData.tcgCustomCollectionCards).toHaveLength(3);
    expect(userData.tcgCollectionCards).toEqual([]);
  });

  it('replaces layout atomically via setBinderLayout and rejects invalid/partial layouts', async () => {
    const db = createFakeDb({
      [USER_A]: {
        updatedAt: '2026-10-01T00:00:00.000Z',
        data: {
          tcgCollectionModelVersion: 3,
          tcgCustomCollections: [
            { id: BINDER_1, name: 'Atomic Binder', createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z' },
          ],
          tcgCustomCollectionCards: [
            { collectionId: BINDER_1, cardId: 'sv03-1', language: 'en', cardName: 'Oddish', addedAt: '2026-09-01T00:01:00.000Z', quantity: 2 },
            { collectionId: BINDER_1, cardId: 'sv03-2', language: 'fr', cardName: 'Ortide', addedAt: '2026-09-01T00:02:00.000Z', quantity: 1 },
          ],
        },
      },
    });

    // Reject missing card
    await expect(setBinderLayout(db.sql, USER_A, 'key-1', BINDER_1, {
      gridPreset: '4x4',
      cardOrder: [{ cardId: 'sv03-1', language: 'en', copyCount: 2 }],
    })).rejects.toMatchObject({ status: 422, code: 'INVALID_LAYOUT' });

    // Reject unknown card
    await expect(setBinderLayout(db.sql, USER_A, 'key-1', BINDER_1, {
      gridPreset: '4x4',
      cardOrder: [
        { cardId: 'sv03-1', language: 'en', copyCount: 2 },
        { cardId: 'sv03-2', language: 'fr', copyIndex: 0 },
        { cardId: 'sv03-99', language: 'en', copyIndex: 0 },
      ],
    })).rejects.toMatchObject({ status: 422, code: 'INVALID_LAYOUT' });

    // Reject duplicate copyIndex
    await expect(setBinderLayout(db.sql, USER_A, 'key-1', BINDER_1, {
      cardOrder: [
        { cardId: 'sv03-1', language: 'en', copyIndex: 0 },
        { cardId: 'sv03-1', language: 'en', copyIndex: 0 },
        { cardId: 'sv03-2', language: 'fr', copyIndex: 0 },
      ],
    })).rejects.toMatchObject({ status: 422, code: 'INVALID_LAYOUT' });

    // None of the rejected calls persisted anything (gridPreset is still default 3x3)
    expect(db.getUserState(USER_A)!.tcgCustomCollectionLayouts).toBeUndefined();

    // Valid atomic update omitting copyIndex (auto-assigns 0 then 1) and changing gridPreset
    const updated = await setBinderLayout(db.sql, USER_A, 'key-1', BINDER_1, {
      gridPreset: '4x3',
      cardOrder: [
        { cardId: 'sv03-2', language: 'fr' },
        { cardId: 'sv03-1', language: 'en' },
        { cardId: 'sv03-1', language: 'en' },
      ],
    });
    expect(updated.layout.gridPreset).toBe('4x3');
    expect(updated.layout.cardOrder).toEqual([
      { cardId: 'sv03-2', language: 'fr', copyIndex: 0 },
      { cardId: 'sv03-1', language: 'en', copyIndex: 0, copyCount: 2 },
    ]);
  });

  it('enforces expectedSnapshot 409 CONFLICT, DB CAS 409 STATE_CONFLICT, read 403, and cross-user 404 on layout routes', async () => {
    const db = createFakeDb({
      [USER_A]: {
        updatedAt: '2026-10-01T00:00:00.000Z',
        data: {
          tcgCollectionModelVersion: 3,
          tcgCustomCollections: [
            { id: BINDER_1, name: 'Constrained Binder', createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z' },
          ],
          tcgCustomCollectionCards: [
            { collectionId: BINDER_1, cardId: 'sv03-1', language: 'en', cardName: 'Oddish', addedAt: '2026-09-01T00:01:00.000Z', quantity: 2 },
          ],
        },
      },
      [USER_B]: {
        updatedAt: '2026-10-01T00:00:00.000Z',
        data: {
          tcgCollectionModelVersion: 3,
          tcgCustomCollections: [
            { id: BINDER_OTHER_USER, name: 'User B Binder', createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z' },
          ],
        },
      },
    });

    getPostgresClient.mockReturnValue(db.sql);

    // Stale expectedSnapshot -> 409 CONFLICT
    await expect(moveBinderCard(db.sql, USER_A, 'key-1', BINDER_1, {
      cardId: 'sv03-1',
      language: 'en',
      copyIndex: 0,
      targetPage: 1,
      targetSlot: 2,
      expectedSnapshot: 'stale-snapshot',
    })).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });

    await expect(setBinderLayout(db.sql, USER_A, 'key-1', BINDER_1, {
      gridPreset: '2x2',
      expectedSnapshot: 'stale-snapshot',
    })).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });

    // Read key gets 200 on GET /layout and 403 on PUT /layout and POST /layout/move
    const readGet = await getBinderLayoutRoute(
      makeRequest(`https://lunidex.app/api/v1/binders/${BINDER_1}/layout`, { token: db.readToken }),
      { params: Promise.resolve({ binderId: BINDER_1 }) },
    );
    expect(readGet.status).toBe(200);

    const readPut = await putBinderLayoutRoute(
      makeRequest(`https://lunidex.app/api/v1/binders/${BINDER_1}/layout`, {
        method: 'PUT',
        token: db.readToken,
        body: { gridPreset: '2x2' },
      }),
      { params: Promise.resolve({ binderId: BINDER_1 }) },
    );
    expect(readPut.status).toBe(403);

    const readMove = await postMoveBinderLayoutRoute(
      makeRequest(`https://lunidex.app/api/v1/binders/${BINDER_1}/layout/move`, {
        method: 'POST',
        token: db.readToken,
        body: { cardId: 'sv03-1', language: 'en', targetPage: 1, targetSlot: 2 },
      }),
      { params: Promise.resolve({ binderId: BINDER_1 }) },
    );
    expect(readMove.status).toBe(403);

    // Cross-user isolation -> 404 on all 3 routes
    const crossGet = await getBinderLayoutRoute(
      makeRequest(`https://lunidex.app/api/v1/binders/${BINDER_1}/layout`, { token: db.userBToken }),
      { params: Promise.resolve({ binderId: BINDER_1 }) },
    );
    expect(crossGet.status).toBe(404);

    const crossPut = await putBinderLayoutRoute(
      makeRequest(`https://lunidex.app/api/v1/binders/${BINDER_1}/layout`, {
        method: 'PUT',
        token: db.userBToken,
        body: { gridPreset: '2x2' },
      }),
      { params: Promise.resolve({ binderId: BINDER_1 }) },
    );
    expect(crossPut.status).toBe(404);

    const crossMove = await postMoveBinderLayoutRoute(
      makeRequest(`https://lunidex.app/api/v1/binders/${BINDER_1}/layout/move`, {
        method: 'POST',
        token: db.userBToken,
        body: { cardId: 'sv03-1', language: 'en', targetPage: 1, targetSlot: 2 },
      }),
      { params: Promise.resolve({ binderId: BINDER_1 }) },
    );
    expect(crossMove.status).toBe(404);

    // DB CAS conflict (3 failed update attempts) -> 409 STATE_CONFLICT
    const conflictSql = vi.fn(async (strings: TemplateStringsArray) => {
      const statement = strings.join('?');
      if (statement.includes('select data, updated_at::text as updated_at')) {
        return [{
          data: structuredClone(db.getUserState(USER_A)!),
          updated_at: '2026-10-01T00:00:00.000Z',
        }];
      }
      if (statement.includes('update public.user_state')) {
        return [];
      }
      return [];
    }) as unknown as PostgresSql;

    await expect(setBinderLayout(conflictSql, USER_A, 'key-1', BINDER_1, {
      gridPreset: '2x2',
    })).rejects.toMatchObject({ status: 409, code: 'STATE_CONFLICT' });
  });
});
