import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  getPostgresClient: vi.fn(),
  getAuthUserFromRequest: vi.fn(),
  ensureAppUser: vi.fn(),
  sql: vi.fn(),
}));

vi.mock('@/lib/database/postgres', () => ({ getPostgresClient: mocks.getPostgresClient }));
vi.mock('@/lib/auth/server', () => ({
  getAuthUserFromRequest: mocks.getAuthUserFromRequest,
  ensureAppUser: mocks.ensureAppUser,
}));
vi.mock('@/lib/api/observed-route', () => ({
  withObservedRouteHandler: (_route: string, _feature: string, handler: (...args: never[]) => unknown) => handler,
  markObservedRouteFailure: <T extends Response>(response: T, error: unknown): T => {
    void error;
    return response;
  },
}));

import { DELETE } from './route';

const userId = '36b8f84d-df4e-4d49-b662-bcde71a8764f';
const collectionId = '126e8648-39da-4fc9-88b2-fd194d28cc5a';
const invokeDelete = DELETE as unknown as (
  request: NextRequest,
  context: { params: Promise<{ collectionId: string }> },
) => Promise<Response>;

describe('owner TCG collection share controls', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.sql.mockResolvedValue([]);
    mocks.getPostgresClient.mockReturnValue(mocks.sql);
    mocks.getAuthUserFromRequest.mockResolvedValue({ id: userId, email: 'owner@example.com', user_metadata: {} });
    mocks.ensureAppUser.mockResolvedValue(true);
  });

  it('deletes the owner-scoped share immediately and returns no-store settings', async () => {
    const request = new NextRequest(`https://lunidex.app/api/tcg/custom-collections/${collectionId}/share`, {
      method: 'DELETE',
      headers: { origin: 'https://lunidex.app' },
    });
    const response = await invokeDelete(request, { params: Promise.resolve({ collectionId }) });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(body).toEqual({ active: false, showQuantities: false, showPrices: false });
    const query = mocks.sql.mock.calls[0]?.[0]?.join('');
    expect(query).toContain('delete from public.tcg_collection_shares');
    expect(mocks.sql.mock.calls[0]?.[1]).toBe(userId);
    expect(mocks.sql.mock.calls[0]?.[2]).toBe(collectionId);
  });

  it('does not write a share revocation for an unauthenticated request', async () => {
    mocks.getAuthUserFromRequest.mockResolvedValue(null);
    const request = new NextRequest(`https://lunidex.app/api/tcg/custom-collections/${collectionId}/share`, {
      method: 'DELETE',
      headers: { origin: 'https://lunidex.app' },
    });
    const response = await invokeDelete(request, { params: Promise.resolve({ collectionId }) });

    expect(response.status).toBe(401);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mocks.sql).not.toHaveBeenCalled();
  });

  it('keeps the existing generic response when a database failure is observed', async () => {
    mocks.sql.mockRejectedValue(Object.assign(new Error('private SQL and credentials'), { code: '08006' }));
    const request = new NextRequest(`https://lunidex.app/api/tcg/custom-collections/${collectionId}/share`, {
      method: 'DELETE',
      headers: { origin: 'https://lunidex.app' },
    });

    const response = await invokeDelete(request, { params: Promise.resolve({ collectionId }) });

    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    await expect(response.json()).resolves.toEqual({ error: 'Share could not be revoked' });
  });
});
