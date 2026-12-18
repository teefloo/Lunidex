import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createApiKeyMaterial } from '@/lib/public-api';
import type { PostgresSql } from '@/lib/database/postgres';
import type { TCGDeck } from '@/types/tcg';
import { GET as listDecks, POST } from './route';
import { DELETE, GET, PATCH } from './[deckId]/route';
import { PUT } from './[deckId]/cards/[cardId]/route';

const { getPostgresClient, getTCGCardCached } = vi.hoisted(() => ({
  getPostgresClient: vi.fn(),
  getTCGCardCached: vi.fn(),
}));
vi.mock('@/lib/database/postgres', () => ({ getPostgresClient }));
vi.mock('@/lib/api/server-cache', () => ({ getTCGCardCached }));

const accountA = '10000000-0000-4000-8000-000000000001';
const accountB = '10000000-0000-4000-8000-000000000002';
const updateTime = '2026-12-17T12:00:00.000Z';
const base = 'https://lunidex.app/api/v1/decks';
const fixtureDeck: TCGDeck = {
  id: 'deck-example',
  name: 'Trainer deck',
  cards: [],
  createdAt: updateTime,
};

function fixture(initialDecks = [fixtureDeck]) {
  const writeKey = createApiKeyMaterial();
  const readKey = createApiKeyMaterial();
  const otherKey = createApiKeyMaterial();
  const keyRows = new Map([
    [writeKey.id, { id: writeKey.id, user_id: accountA, key_hash: writeKey.hash, permission: 'read_write' }],
    [readKey.id, { id: readKey.id, user_id: accountA, key_hash: readKey.hash, permission: 'read' }],
    [otherKey.id, { id: otherKey.id, user_id: accountB, key_hash: otherKey.hash, permission: 'read_write' }],
  ]);
  const rows = new Map<string, { data: Record<string, unknown>; updated_at: string }>([
    [accountA, { data: { tcgDecks: initialDecks, favorites: [25] }, updated_at: updateTime }],
    [accountB, { data: { tcgDecks: [] }, updated_at: updateTime }],
  ]);
  const sql = vi.fn(async (parts: TemplateStringsArray, ...values: string[]) => {
    const statement = parts.join('?');
    if (statement.includes('from public.api_keys k')) {
      const key = keyRows.get(values[0]);
      return key ? [{ ...key, deletion_state: 'active' }] : [];
    }
    if (statement.includes('select deletion_state')) return [{ deletion_state: 'active' }];
    if (statement.includes('select data, updated_at::text as updated_at')) {
      const row = rows.get(values[0]);
      return row ? [row] : [];
    }
    if (statement.includes('update public.user_state')) {
      const [data, accountId, timestamp] = values;
      const row = rows.get(accountId);
      if (row?.updated_at !== timestamp) return [];
      const next = { data: JSON.parse(data) as Record<string, unknown>, updated_at: new Date(Date.parse(timestamp) + 1).toISOString() };
      rows.set(accountId, next);
      return [next];
    }
    if (/api_(keys|usage)/.test(statement)) return [];
    throw new Error('Unexpected SQL in deck route test');
  }) as unknown as PostgresSql;
  const tx = (parts: TemplateStringsArray, ...values: unknown[]) => ({ statement: parts.join('?'), values });
  sql.transaction = (async (callback) => {
    const steps = callback(tx as unknown as PostgresSql) as unknown as ReturnType<typeof tx>[];
    const reserved = JSON.parse(String(steps[1].values[0])) as { bucket_type: string }[];
    const locked = reserved.map((bucket) => ({ ...bucket, request_count: 0 }));
    return [[{ id: accountA }], [], locked, locked];
  }) as PostgresSql['transaction'];
  getPostgresClient.mockReturnValue(sql);
  return { rows, token: writeKey.token, readToken: readKey.token, otherToken: otherKey.token };
}

function request(token: string | undefined, method = 'GET', path = '', body?: unknown): NextRequest {
  return new NextRequest(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const deckCtx = { params: Promise.resolve({ deckId: fixtureDeck.id }) };
const cardCtx = (cardId: string) => ({ params: Promise.resolve({ deckId: fixtureDeck.id, cardId }) });

describe('account-scoped public TCG deck API', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    getTCGCardCached.mockImplementation(async (id: string) => ({
      id, name: 'Test card', localId: id.split('-').at(-1), set: { id: 'base1', name: 'Base', cardCount: { official: 102 } },
      ...(id === 'base1-098' ? { category: 'Energy', energyType: 'Normal' }
        : id === 'base1-099' ? { category: 'Energy', energyType: 'Special' } : { category: 'Pokemon' }),
    }));
  });

  it('creates and renames a deck without modifying unrelated state, and prevents stale edits', async () => {
    const db = fixture();
    const created = await POST(request(db.token, 'POST', '', { name: '  My new deck  ' }));
    expect(created.status).toBe(201);
    const { data: { deck } } = await created.json();
    expect(deck).toMatchObject({ name: 'My new deck', cards: [] });

    const detailBefore = await GET(request(db.token), deckCtx);
    const { data: { snapshot } } = await detailBefore.json();
    const changed = await PATCH(request(db.token, 'PATCH', '', { name: 'New name', expectedSnapshot: snapshot }), deckCtx);
    expect(changed.status).toBe(200);
    expect((await changed.json()).data.deck.name).toBe('New name');
    expect(db.rows.get(accountA)?.data.favorites).toEqual([25]);
    expect(db.rows.get(accountA)?.data.__sync).toMatchObject({
      fields: { tcgDecks: { clock: expect.any(Number), deviceId: expect.stringMatching(/^api:/) } },
    });

    const stale = await PATCH(request(db.token, 'PATCH', '', { name: 'Third name', expectedSnapshot: snapshot }), deckCtx);
    expect(stale.status).toBe(409);
    expect((await stale.json()).error.code).toBe('CONFLICT');
  });

  it('paginates only the caller’s decks and rejects a cursor from an older list', async () => {
    const db = fixture([fixtureDeck, { ...fixtureDeck, id: 'deck-next', name: 'Second' }]);
    const first = await listDecks(request(db.token, 'GET', '?limit=1'));
    const { data, meta } = await first.json();
    expect(data).toEqual([fixtureDeck]);
    expect(meta.total).toBe(2);
    const second = await listDecks(request(db.token, 'GET', `?limit=1&cursor=${meta.nextCursor}`));
    expect((await second.json()).data).toMatchObject([{ id: 'deck-next' }]);
    await PATCH(request(db.token, 'PATCH', '', { name: 'After cursor' }), deckCtx);
    expect((await listDecks(request(db.token, 'GET', `?cursor=${meta.nextCursor}`))).status).toBe(409);
    expect((await (await listDecks(request(db.otherToken))).json()).data).toEqual([]);
  });

  it('uses absolute quantities, caps ordinary and Special Energy copies, and caps the deck at sixty', async () => {
    const db = fixture();
    const update = (cardId: string, quantity: number) => PUT(request(db.token, 'PUT', '', { language: 'fr', quantity }), cardCtx(cardId));
    expect((await update('base1-001', 5)).status).toBe(422);
    expect((await update('base1-099', 5)).status).toBe(422);
    expect((await update('base1-001', 4)).status).toBe(200);
    const repeated = await update('base1-001', 4);
    expect((await repeated.json()).data.deck.cards).toEqual([{ cardId: 'base1-001', quantity: 4 }]);
    expect((await update('base1-098', 57)).status).toBe(422);
    expect((await update('base1-098', 56)).status).toBe(200);
    const removed = await update('base1-001', 0);
    expect((await removed.json()).data.deck.cards).toEqual([{ cardId: 'base1-098', quantity: 56 }]);
    expect(db.rows.get(accountA)?.data.tcgOwnedCards).toEqual([]);
  });

  it.each([
    ['fr', 'base1-98', 'Energy', 'De base'],
    ['de', 'base1-98', 'Energy', 'Basis'],
    ['it', 'base1-98', 'Energia', 'Base'],
    ['es', 'sve-001', 'Energía', 'Básico'],
    ['pt', 'sve-001', 'Energia', 'Normal'],
  ])('allows a fifth Basic Energy copy with %s TCGdex metadata', async (language, cardId, category, energyType) => {
    const db = fixture([{ ...fixtureDeck, cards: [{ cardId, quantity: 4 }] }]);
    // French and German categories are already normalized by the adapter;
    // other locales can retain the category and subtype from TCGdex.
    getTCGCardCached.mockResolvedValueOnce({ id: cardId, category, energyType });
    const result = await PUT(request(db.token, 'PUT', '', { language, quantity: 5 }), cardCtx(cardId));
    expect(result.status).toBe(200);
    expect((await result.json()).data.deck.cards).toEqual([{ cardId, quantity: 5 }]);
  });

  it.each([
    ['localized Special Energy', { energyType: 'Spécial' }, 422, 'DECK_COPY_LIMIT_REACHED'],
    ['an unknown subtype', { energyType: 'Unknown' }, 422, 'DECK_COPY_LIMIT_REACHED'],
    ['an absent subtype', {}, 422, 'DECK_COPY_LIMIT_REACHED'],
    ['a non-Energy card', { category: 'Pokemon', energyType: 'De base' }, 422, 'DECK_COPY_LIMIT_REACHED'],
    ['unavailable card metadata', null, 502, 'CARD_DATA_UNAVAILABLE'],
  ] as const)('does not permit a fifth copy for %s', async (_label, subtype, status, code) => {
    const cardId = 'base1-96';
    const cards = [{ cardId, quantity: 4 }];
    const db = fixture([{ ...fixtureDeck, cards }]);
    getTCGCardCached.mockResolvedValueOnce(subtype === null ? null : { id: cardId, category: 'Energy', ...subtype });
    const result = await PUT(request(db.token, 'PUT', '', { language: 'fr', quantity: 5 }), cardCtx(cardId));
    expect(result.status).toBe(status);
    expect((await result.json()).error.code).toBe(code);
    const saved = await GET(request(db.token), deckCtx);
    expect((await saved.json()).data.deck.cards).toEqual(cards);
  });

  it('requires bearer write permission, uses private responses, and never deletes another account’s deck', async () => {
    const db = fixture();
    expect((await GET(request(undefined), deckCtx)).status).toBe(401);
    const readResponse = await GET(request(db.readToken), deckCtx);
    expect(readResponse.status).toBe(200);
    expect(readResponse.headers.get('cache-control')).toBe('private, no-store');
    expect((await PATCH(request(db.readToken, 'PATCH', '', { name: 'Forbidden' }), deckCtx)).status).toBe(403);
    expect((await DELETE(request(db.otherToken, 'DELETE', '', { confirm: true }), deckCtx)).status).toBe(404);
    expect((await DELETE(request(db.token, 'DELETE', '', {}), deckCtx)).status).toBe(422);
    expect((await DELETE(request(db.token, 'DELETE', '', { confirm: true }), deckCtx)).status).toBe(200);
    expect((await GET(request(db.token), deckCtx)).status).toBe(404);
  });
});
