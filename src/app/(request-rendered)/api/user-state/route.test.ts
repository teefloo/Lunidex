import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  sql: vi.fn(),
  getPostgresClient: vi.fn(),
  getAuthUserFromRequest: vi.fn(),
  ensureAppUser: vi.fn(),
  consumeRouteRateLimit: vi.fn(),
  requireTrustedMutationOrigin: vi.fn(),
}));

vi.mock('@/lib/database/postgres', () => ({
  getPostgresClient: mocks.getPostgresClient,
}));
vi.mock('@/lib/auth/server', () => ({
  getAuthUserFromRequest: mocks.getAuthUserFromRequest,
  ensureAppUser: mocks.ensureAppUser,
}));
vi.mock('@/lib/rate-limit-store', () => ({
  consumeRouteRateLimit: mocks.consumeRouteRateLimit,
}));
vi.mock('@/lib/api/observed-route', () => ({
  withObservedRouteHandler: (_path: string, _feature: string, handler: (request: NextRequest) => Promise<Response>) => handler,
}));
vi.mock('@/lib/api/route-helpers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/route-helpers')>();
  return {
    ...actual,
    requireTrustedMutationOrigin: mocks.requireTrustedMutationOrigin,
  };
});

import { GET, PUT } from './route';

function makeGetRequest(): NextRequest {
  return new NextRequest('https://lunidex.app/api/user-state', { method: 'GET' });
}

function makePutRequest(body: unknown, rawBody?: string): NextRequest {
  const text = rawBody ?? JSON.stringify(body);
  return new NextRequest('https://lunidex.app/api/user-state', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: text,
  });
}

describe('/api/user-state', () => {
  const user = { id: '00000000-0000-4000-8000-000000000001', email: 'trainer@lunidex.app' };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getPostgresClient.mockReturnValue(mocks.sql);
    mocks.getAuthUserFromRequest.mockResolvedValue(user);
    mocks.ensureAppUser.mockResolvedValue(true);
    mocks.consumeRouteRateLimit.mockResolvedValue({
      allowed: true,
      remaining: 59,
      resetAt: Date.now() + 60_000,
      backend: 'postgres',
    });
    mocks.requireTrustedMutationOrigin.mockReturnValue(null);
  });

  it('returns 401 on GET /api/user-state when unauthenticated', async () => {
    mocks.getAuthUserFromRequest.mockResolvedValueOnce(null);

    const response = await GET(makeGetRequest());

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: 'Authentication required' });
  });

  it('returns 200 on GET /api/user-state with representative user state data', async () => {
    const collectionId = '126e8648-39da-4fc9-88b2-fd194d28cc5a';
    const investmentId = '226e8648-39da-4fc9-88b2-fd194d28cc5b';
    const storedData = {
      favorites: [25, 150],
      tcgWishlistCards: ['base1-4'],
      tcgCustomCollections: [{
        id: collectionId,
        name: 'Binder',
        createdAt: '2026-10-19T10:00:00.000Z',
        updatedAt: '2026-10-19T10:00:00.000Z',
      }],
      tcgCustomCollectionCards: [{
        collectionId,
        cardId: 'base1-4',
        language: 'en',
        cardName: 'Charizard',
        quantity: 1,
        addedAt: '2026-10-19T10:00:00.000Z',
      }],
      tcgCustomCollectionLayouts: [{
        collectionId,
        gridPreset: '3x3',
        cardOrder: [{ cardId: 'base1-4', language: 'en', copyIndex: 0 }],
      }],
      tcgInvestments: [{
        id: investmentId,
        cardId: 'base1-4',
        cardName: 'Charizard',
        setId: 'base1',
        language: 'en',
        variant: 'holo',
        printing: '',
        condition: 'nm',
        quantity: 1,
        unitCostCents: 25000,
        feesCents: 0,
        acquiredOn: null,
        valuation: null,
        createdAt: '2026-10-19T10:00:00.000Z',
        updatedAt: '2026-10-19T10:00:00.000Z',
      }],
    };
    mocks.sql.mockResolvedValueOnce([{ data: storedData, updated_at: '2026-10-20T10:00:00.000Z' }]);

    const response = await GET(makeGetRequest());

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      accountId: user.id,
      data: expect.objectContaining({
        favorites: [25, 150],
        tcgWishlistCards: ['base1-4'],
        tcgCustomCollections: storedData.tcgCustomCollections,
        tcgCustomCollectionCards: storedData.tcgCustomCollectionCards,
        tcgCustomCollectionLayouts: storedData.tcgCustomCollectionLayouts,
        tcgInvestments: storedData.tcgInvestments,
      }),
      updatedAt: '2026-10-20T10:00:00.000Z',
    });
  });

  it('returns 200 on PUT /api/user-state when authenticated and version matches', async () => {
    const payload = {
      data: { favorites: [25], tcgWishlistCards: ['base1-4'] },
      expectedUpdatedAt: '2026-10-20T10:00:00.000Z',
    };
    mocks.sql.mockResolvedValueOnce([{ updated_at: '2026-10-20T10:01:00.000Z' }]);

    const response = await PUT(makePutRequest(payload));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      ok: true,
      data: payload.data,
      updatedAt: '2026-10-20T10:01:00.000Z',
    });
    const queryText = (mocks.sql.mock.calls[0]?.[0] as TemplateStringsArray).join('?');
    expect(queryText).toMatch(/returning\s+updated_at::text as updated_at/i);
    expect(queryText).not.toMatch(/returning\s+data\b/i);
  });

  it('returns 409 on PUT /api/user-state when optimistic lock conflicts', async () => {
    const serverData = { favorites: [150] };
    mocks.sql
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ data: serverData, updated_at: '2026-10-20T10:02:00.000Z' }]);

    const response = await PUT(makePutRequest({
      data: { favorites: [25] },
      expectedUpdatedAt: '2026-10-20T10:00:00.000Z',
    }));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      conflict: true,
      data: serverData,
      updatedAt: '2026-10-20T10:02:00.000Z',
    });
  });

  it('returns 413 on PUT /api/user-state when payload exceeds 2MB', async () => {
    const oversized = JSON.stringify({
      data: { favorites: [1], padding: 'x'.repeat(2_000_100) },
      expectedUpdatedAt: null,
    });

    const response = await PUT(makePutRequest(null, oversized));

    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: 'State payload is too large' });
  });
});
